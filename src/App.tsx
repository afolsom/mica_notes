import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, Info, X } from 'lucide-react';
import { DraggingSidebarFile, FileExplorerSidebar } from './components/FileExplorerSidebar';
import { FormatToolbar } from './components/FormatToolbar';
import type { LinkInsertPayload } from './components/LinkEditorDialog';
import { MultiPaneWorkspace } from './components/MultiPaneWorkspace';
import type { MathInsertPayload } from './components/MathEditorDialog';
import { NoteLabelsBar } from './components/NoteLabelsBar';
import type { NoteLinkInsertPayload } from './components/NoteLinkDialog';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TitleTabBar } from './components/TitleTabBar';
import { AnchorRectLike, DatePickerPopover } from './components/DatePickerPopover';

const MindmapView = lazy(() =>
  import('./components/MindmapView').then((m) => ({ default: m.MindmapView }))
);
const MathEditorDialog = lazy(() =>
  import('./components/MathEditorDialog').then((m) => ({ default: m.MathEditorDialog }))
);
const LinkEditorDialog = lazy(() =>
  import('./components/LinkEditorDialog').then((m) => ({ default: m.LinkEditorDialog }))
);
const NoteLinkDialog = lazy(() =>
  import('./components/NoteLinkDialog').then((m) => ({ default: m.NoteLinkDialog }))
);
const MoveNodeDialog = lazy(() =>
  import('./components/Dialogs').then((m) => ({ default: m.MoveNodeDialog }))
);
const DeleteConfirmDialog = lazy(() =>
  import('./components/Dialogs').then((m) => ({ default: m.DeleteConfirmDialog }))
);
import {
  DesktopWorkspacePayload,
  EditorHandle,
  FSADirectoryHandle,
  PaneLayout,
  SortMode,
  StorageSource,
  ToastNotice,
  ViewMode,
  WorkspaceNode,
} from './types/notes';
import { PdfDocumentStats } from './types/pdf';
import {
  computeBacklinks,
  getNoteStem,
  normalizeWikiTarget,
  resolveWikiLinkTarget,
  rewriteWikiLinksForRename,
  UnlinkedMentionEntry,
} from './utils/backlinksUtils';
import { DEFAULT_WORKSPACE_NODES } from './utils/defaultWorkspace';
import {
  buildTree,
  canPickLocalDirectory,
  clearLastDirectoryHandle,
  createFolderOnDisk,
  deleteEntryOnDisk,
  downloadSingleFile,
  ensureFlowchartExtension,
  ensureMarkdownExtension,
  ensurePdfExtension,
  exportWorkspaceZip,
  getBaseName,
  isFlowchartFile,
  isPdfFile,
  joinPath,
  loadLastDirectoryHandle,
  moveFileOnDisk,
  moveFolderOnDisk,
  parseImportedFileList,
  queryDirectoryPermission,
  readLocalDirectoryRecursive,
  requestDirectoryPermission,
  sanitizeName,
  saveLastDirectoryHandle,
  splitFileNameAndExt,
  stripFlowchartExtension,
  writeFileToDisk,
} from './utils/localFs';
import {
  copyPdfBytes,
  deletePdfBytes,
  deletePdfBytesByPrefix,
  getCachedPdfBytes,
  movePdfBytes,
  resolvePdfBytes,
  setPdfBytes,
  uint8ToBase64,
} from './utils/pdfBinaryStore';
import {
  applyMarkdownFormat,
  computeDocumentStats,
  extractHeadings,
  FormatAction,
  slugifyHeading,
} from './utils/markdownUtils';
import { extractNoteLabels, setMarkdownLabels } from './utils/frontmatterUtils';
import {
  applyTemplateToMarkdown,
  isTemplateNote,
  TEMPLATE_LABEL,
  TemplateApplyMode,
} from './utils/templateUtils';
import {
  createEmptyFlowchart,
  createSampleFlowchart,
  parseFlowchartContent,
  readLegacyFlowcharts,
  rewriteFlowchartFileContentLinkedNoteIds,
  serializeFlowchartContent,
} from './utils/flowchartUtils';
import { looksLikeUrl } from './utils/urlUtils';
import {
  DateFormatStyle,
  findDatesInMarkdown,
  formatIsoDate,
  getTodayIsoDate,
  loadPreferredDateFormat,
} from './utils/dateUtils';

const STORAGE_KEY_NODES = 'mica_notes_workspace_v1';
const STORAGE_KEY_PREFS = 'mica_notes_prefs_v2';
const STORAGE_KEY_DISK_SESSION = 'mica_notes_disk_session_v1';

interface DiskSessionState {
  folderName: string;
  activeFileId: string | null;
  openTabIds: string[];
  paneLayout?: PaneLayout;
  paneFileIds?: Array<string | null>;
}

function getPaneCount(layout: PaneLayout): number {
  if (layout === 'single') return 1;
  if (layout === 'grid') return 4;
  return 2;
}

function isValidPaneLayout(value: unknown): value is PaneLayout {
  return value === 'single' || value === 'vertical' || value === 'horizontal' || value === 'grid';
}

function normalizePaneSlots(slots: Array<string | null | undefined>): Array<string | null> {
  return [slots[0] ?? null, slots[1] ?? null, slots[2] ?? null, slots[3] ?? null];
}

function fillPaneSlots(
  current: Array<string | null>,
  targetCount: number,
  allNodes: WorkspaceNode[],
  preferredTabIds: string[]
): Array<string | null> {
  const next = normalizePaneSlots(current);
  const existingFileIds = new Set(allNodes.filter((n) => n.type === 'file').map((n) => n.id));

  // Clear stale references
  for (let i = 0; i < 4; i++) {
    if (next[i] && !existingFileIds.has(next[i]!)) {
      next[i] = null;
    }
  }

  const used = new Set<string>();
  for (let i = 0; i < targetCount; i++) {
    if (next[i]) used.add(next[i]!);
  }

  const candidates: string[] = [];
  for (const id of preferredTabIds) {
    if (existingFileIds.has(id) && !used.has(id) && !candidates.includes(id)) {
      candidates.push(id);
    }
  }
  for (const node of allNodes) {
    if (node.type === 'file' && !used.has(node.id) && !candidates.includes(node.id)) {
      candidates.push(node.id);
    }
  }

  let candidateIdx = 0;
  for (let i = 0; i < targetCount; i++) {
    if (!next[i] && candidateIdx < candidates.length) {
      next[i] = candidates[candidateIdx++];
    }
  }

  return next;
}

function loadDiskSession(): DiskSessionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DISK_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DiskSessionState>;
    if (typeof parsed.folderName !== 'string') return null;
    return {
      folderName: parsed.folderName,
      activeFileId: typeof parsed.activeFileId === 'string' ? parsed.activeFileId : null,
      openTabIds: Array.isArray(parsed.openTabIds)
        ? parsed.openTabIds.filter((id): id is string => typeof id === 'string')
        : [],
      paneLayout: isValidPaneLayout(parsed.paneLayout) ? parsed.paneLayout : undefined,
      paneFileIds: Array.isArray(parsed.paneFileIds)
        ? normalizePaneSlots(
            parsed.paneFileIds.map((id) => (typeof id === 'string' ? id : null))
          )
        : undefined,
    };
  } catch {
    return null;
  }
}

function saveDiskSession(session: DiskSessionState | null): void {
  try {
    if (!session) {
      localStorage.removeItem(STORAGE_KEY_DISK_SESSION);
    } else {
      localStorage.setItem(STORAGE_KEY_DISK_SESSION, JSON.stringify(session));
    }
  } catch {
    // ignore storage quota errors
  }
}

interface HistoryEntry {
  past: string[];
  future: string[];
}

function loadInitialNodes(): WorkspaceNode[] {
  let baseNodes: WorkspaceNode[] | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_NODES);
    if (raw) {
      const parsed = JSON.parse(raw) as WorkspaceNode[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        baseNodes = parsed;
      }
    }
  } catch {
    // Fallback to starter workspace
  }

  const isFreshStarter = baseNodes === null;
  const result: WorkspaceNode[] = baseNodes ? [...baseNodes] : [...DEFAULT_WORKSPACE_NODES];

  // One-time seamless migration of legacy localStorage flowcharts into root .flow files
  const hasAnyFlowFile = result.some((n) => n.type === 'file' && isFlowchartFile(n.name));
  if (!hasAnyFlowFile) {
    const existingIds = new Set(result.map((n) => n.id.toLowerCase()));
    const legacyDocs = readLegacyFlowcharts();
    const docsToSeed =
      legacyDocs.length > 0
        ? legacyDocs
        : isFreshStarter
        ? [createSampleFlowchart(result)]
        : [];

    for (const doc of docsToSeed) {
      const baseName = ensureFlowchartExtension(doc.name || 'Project Workflow');
      let candidate = baseName;
      let counter = 2;
      while (existingIds.has(candidate.toLowerCase())) {
        const { stem, ext } = splitFileNameAndExt(baseName);
        candidate = `${stem} (${counter})${ext}`;
        counter += 1;
      }
      existingIds.add(candidate.toLowerCase());
      result.push({
        id: candidate,
        name: candidate,
        type: 'file',
        parentId: null,
        content: serializeFlowchartContent({ ...doc, id: candidate, name: stripFlowchartExtension(candidate) }),
        updatedAt: doc.updatedAt || Date.now(),
      });
    }
  }

  // One-time seed of attached sample PDF so reading, TOC, and Folio-compatible annotations work immediately
  const pdfSeedKey = 'mica_notes_sample_pdf_seeded_v1';
  let pdfAlreadySeeded = false;
  try {
    pdfAlreadySeeded = Boolean(localStorage.getItem(pdfSeedKey));
  } catch {
    pdfAlreadySeeded = false;
  }
  const samplePdfUrl =
    '/assets/aistudio/trump_vs_barbara_birthright_citizenship_scotus_ruling_dc8c1e42.pdf';
  const hasSamplePdf = result.some((n) => n.type === 'file' && n.binaryUrl === samplePdfUrl);
  if (!hasSamplePdf && (isFreshStarter || !pdfAlreadySeeded)) {
    const existingIds = new Set(result.map((n) => n.id.toLowerCase()));
    const baseName = 'Trump v. Barbara (SCOTUS 2026).pdf';
    let candidate = baseName;
    let counter = 2;
    while (existingIds.has(candidate.toLowerCase())) {
      const { stem, ext } = splitFileNameAndExt(baseName);
      candidate = `${stem} (${counter})${ext}`;
      counter += 1;
    }
    result.push({
      id: candidate,
      name: candidate,
      type: 'file',
      parentId: null,
      content: '',
      binaryUrl: samplePdfUrl,
      updatedAt: Date.now(),
    });
    try {
      localStorage.setItem(pdfSeedKey, '1');
    } catch {
      // ignore storage quota errors
    }
  }

  return result;
}

function loadInitialPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (raw) {
      return JSON.parse(raw) as {
        theme?: 'light' | 'dark';
        viewMode?: ViewMode;
        paneLayout?: PaneLayout;
        splitRatio?: number;
        sidebarWidth?: number;
        sortMode?: SortMode;
        syncScroll?: boolean;
        outlineOpen?: boolean;
        backlinksOpen?: boolean;
      };
    }
  } catch {
    // ignore
  }
  return {};
}

export default function App() {
  const initialPrefs = useMemo(() => loadInitialPrefs(), []);
  const initialNodes = useMemo(() => loadInitialNodes(), []);
  const initialPaneLayout: PaneLayout = isValidPaneLayout(initialPrefs.paneLayout)
    ? initialPrefs.paneLayout
    : 'single';
  const initialPanes = useMemo(() => {
    const first = initialNodes.find((n) => n.type === 'file')?.id ?? null;
    return fillPaneSlots(
      [first, null, null, null],
      getPaneCount(initialPaneLayout),
      initialNodes,
      first ? [first] : []
    );
  }, [initialNodes, initialPaneLayout]);

  const [nodes, setNodes] = useState<WorkspaceNode[]>(initialNodes);
  const [storageSource, setStorageSource] = useState<StorageSource>('browser');
  const [diskRootHandle, setDiskRootHandle] = useState<FSADirectoryHandle | null>(null);
  const [localFolderName, setLocalFolderName] = useState<string | null>(null);
  const [pendingRestoreHandle, setPendingRestoreHandle] = useState<FSADirectoryHandle | null>(null);
  const [reconnectingSavedFolder, setReconnectingSavedFolder] = useState<boolean>(false);

  const [paneLayout, setPaneLayout] = useState<PaneLayout>(initialPaneLayout);
  const [paneFileIds, setPaneFileIds] = useState<Array<string | null>>(initialPanes);
  const [activePaneIndex, setActivePaneIndex] = useState<number>(0);

  const [openTabIds, setOpenTabIds] = useState<string[]>(() => {
    const visible = initialPanes
      .slice(0, getPaneCount(initialPaneLayout))
      .filter((id): id is string => Boolean(id));
    if (visible.length > 0) return Array.from(new Set(visible));
    const first = initialNodes.find((n) => n.type === 'file');
    return first ? [first.id] : [];
  });
  const activeFileId = paneFileIds[activePaneIndex] ?? null;
  const [dirtyFileIds, setDirtyFileIds] = useState<Set<string>>(() => new Set());

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set(['Projects', 'Meeting Notes', 'Journal'])
  );
  const [sortMode, setSortMode] = useState<SortMode>(initialPrefs.sortMode ?? 'name');
  const [viewMode, setViewMode] = useState<ViewMode>(initialPrefs.viewMode ?? 'live');
  const [splitRatio, setSplitRatio] = useState<number>(initialPrefs.splitRatio ?? 50);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(initialPrefs.sidebarWidth ?? 272);
  const [draggingSidebar, setDraggingSidebar] = useState<boolean>(false);
  const [draggingSidebarFile, setDraggingSidebarFile] = useState<DraggingSidebarFile | null>(null);
  const [syncScroll, setSyncScroll] = useState<boolean>(initialPrefs.syncScroll ?? true);
  const [outlineOpen, setOutlineOpen] = useState<boolean>(initialPrefs.outlineOpen ?? false);
  const [backlinksOpen, setBacklinksOpen] = useState<boolean>(initialPrefs.backlinksOpen ?? false);
  const [theme, setTheme] = useState<'light' | 'dark'>(initialPrefs.theme ?? 'light');

  const [cursorPos, setCursorPos] = useState<number>(0);
  const [moveTargetNode, setMoveTargetNode] = useState<WorkspaceNode | null>(null);
  const [deleteTargetNode, setDeleteTargetNode] = useState<WorkspaceNode | null>(null);
  const [mathModalState, setMathModalState] = useState<{
    open: boolean;
    initialLatex: string;
    initialDisplayMode: boolean;
    selStart: number;
    selEnd: number;
  } | null>(null);
  const [linkModalState, setLinkModalState] = useState<{
    open: boolean;
    initialTitle: string;
    initialUrl: string;
    isEditingExisting: boolean;
    selStart: number;
    selEnd: number;
  } | null>(null);
  const [noteLinkModalState, setNoteLinkModalState] = useState<{
    open: boolean;
    initialTarget: string;
    initialAlias: string;
    selStart: number;
    selEnd: number;
  } | null>(null);
  const [datePopoverState, setDatePopoverState] = useState<{
    fileId: string;
    mode: 'insert' | 'edit';
    initialIsoDate: string;
    initialFormat: DateFormatStyle;
    selStart: number;
    selEnd: number;
    anchorRect: AnchorRectLike;
  } | null>(null);
  const [activeLabelFilter, setActiveLabelFilter] = useState<string | null>(null);
  const [mindmapOpen, setMindmapOpen] = useState<boolean>(false);
  const [mindmapSelectedLabels, setMindmapSelectedLabels] = useState<string[]>([]);
  const [labelFocusTick, setLabelFocusTick] = useState<number>(0);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [pdfStatsMap, setPdfStatsMap] = useState<Record<string, PdfDocumentStats>>({});
  const [pdfDiskRevisions, setPdfDiskRevisions] = useState<Record<string, number>>({});

  const historyRef = useRef<Map<string, HistoryEntry>>(new Map());
  const [, forceHistoryTick] = useState(0);
  const paneEditorRef0 = useRef<EditorHandle | null>(null);
  const paneEditorRef1 = useRef<EditorHandle | null>(null);
  const paneEditorRef2 = useRef<EditorHandle | null>(null);
  const paneEditorRef3 = useRef<EditorHandle | null>(null);
  const paneEditorRefs = useMemo(
    () => [paneEditorRef0, paneEditorRef1, paneEditorRef2, paneEditorRef3],
    []
  );
  const activePaneIndexRef = useRef<number>(activePaneIndex);
  activePaneIndexRef.current = activePaneIndex;
  const paneLayoutRef = useRef<PaneLayout>(paneLayout);
  paneLayoutRef.current = paneLayout;

  useEffect(() => {
    const clearDrag = () => setDraggingSidebarFile(null);
    window.addEventListener('dragend', clearDrag);
    return () => window.removeEventListener('dragend', clearDrag);
  }, []);
  const getActiveEditor = useCallback(
    () => paneEditorRefs[activePaneIndexRef.current]?.current ?? null,
    [paneEditorRefs]
  );
  const fallbackFolderInputRef = useRef<HTMLInputElement>(null);
  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const clearSaveTimersForTarget = useCallback((targetId: string, isFolder: boolean) => {
    const prefix = `${targetId}/`;
    for (const [id, timerId] of Array.from(saveTimersRef.current.entries())) {
      if (id === targetId || (isFolder && id.startsWith(prefix))) {
        window.clearTimeout(timerId);
        saveTimersRef.current.delete(id);
      }
    }
  }, []);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Persist UI preferences
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY_PREFS,
        JSON.stringify({
          theme,
          viewMode,
          paneLayout,
          splitRatio,
          sidebarWidth,
          sortMode,
          syncScroll,
          outlineOpen,
          backlinksOpen,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    theme,
    viewMode,
    paneLayout,
    splitRatio,
    sidebarWidth,
    sortMode,
    syncScroll,
    outlineOpen,
    backlinksOpen,
  ]);

  // Refs and debounced persistence for browser-backed workspace (notes + .flow files)
  const pendingPersistRef = useRef<{
    nodes: WorkspaceNode[];
    storageSource: StorageSource;
    nodesDirty: boolean;
  }>({
    nodes,
    storageSource,
    nodesDirty: false,
  });

  pendingPersistRef.current.nodes = nodes;
  pendingPersistRef.current.storageSource = storageSource;

  const flushLocalPersistence = useCallback(() => {
    const state = pendingPersistRef.current;
    if (state.nodesDirty && state.storageSource === 'browser') {
      try {
        localStorage.setItem(STORAGE_KEY_NODES, JSON.stringify(state.nodes));
        state.nodesDirty = false;
      } catch {
        // ignore storage quota errors
      }
    }
  }, []);

  // Debounce browser workspace serialization to keep typing and flowchart dragging silky smooth
  const hasMountedNodesRef = useRef(false);
  useEffect(() => {
    if (!hasMountedNodesRef.current) {
      hasMountedNodesRef.current = true;
      return;
    }
    if (storageSource !== 'browser') return;
    pendingPersistRef.current.nodesDirty = true;
    const timer = window.setTimeout(() => {
      flushLocalPersistence();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [nodes, storageSource, flushLocalPersistence]);

  // Flush any pending debounced saves when closing or backgrounding the app
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLocalPersistence();
      }
    };
    window.addEventListener('pagehide', flushLocalPersistence);
    window.addEventListener('beforeunload', flushLocalPersistence);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      flushLocalPersistence();
      window.removeEventListener('pagehide', flushLocalPersistence);
      window.removeEventListener('beforeunload', flushLocalPersistence);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushLocalPersistence]);

  // Resizable sidebar drag (rAF-throttled)
  useEffect(() => {
    if (!draggingSidebar) return;
    let rafId: number | null = null;
    let latestX = 0;
    const apply = () => {
      rafId = null;
      const clamped = Math.max(220, Math.min(380, latestX));
      setSidebarWidth(clamped);
    };
    const onMove = (e: MouseEvent) => {
      latestX = e.clientX;
      if (rafId === null) {
        rafId = requestAnimationFrame(apply);
      }
    };
    const onUp = () => setDraggingSidebar(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [draggingSidebar]);

  // Global keyboard shortcut: Ctrl+\ toggles Explorer sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showNotice = useCallback(
    (
      title: string,
      tone: ToastNotice['tone'] = 'info',
      detail?: string,
      actionLabel?: string,
      onAction?: () => void
    ) => {
      const id = `${Date.now()}-${Math.random()}`;
      setNotice({ id, title, detail, tone, actionLabel, onAction });
    },
    []
  );

  // Auto-dismiss transient info/success notices without action buttons
  useEffect(() => {
    if (!notice || notice.actionLabel) return;
    const t = window.setTimeout(() => setNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    setDatePopoverState(null);
  }, [activeFileId, viewMode]);

  const nodesMap = useMemo(() => {
    const m = new Map<string, WorkspaceNode>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  const tree = useMemo(() => buildTree(nodes, sortMode), [nodes, sortMode]);

  const activeFile = useMemo(() => {
    if (!activeFileId) return null;
    const found = nodesMap.get(activeFileId);
    return found && found.type === 'file' ? found : null;
  }, [activeFileId, nodesMap]);

  const isActiveFileFlowchart = Boolean(activeFile && isFlowchartFile(activeFile.name));
  const isActiveFilePdf = Boolean(activeFile && isPdfFile(activeFile.name));
  const activePdfStats =
    activeFile && isActiveFilePdf ? pdfStatsMap[activeFile.id] ?? null : null;

  const activeFlowchartStats = useMemo(() => {
    if (!activeFile || !isFlowchartFile(activeFile.name)) return null;
    const doc = parseFlowchartContent(activeFile.content, activeFile.id, activeFile.name);
    return { shapes: doc.nodes.length, arrows: doc.edges.length };
  }, [activeFile]);

  const docStats = useMemo(
    () =>
      isActiveFileFlowchart || isActiveFilePdf
        ? { line: 1, col: 1, words: 0, chars: 0, readingMinutes: 0 }
        : computeDocumentStats(activeFile?.content ?? '', cursorPos),
    [activeFile?.content, cursorPos, isActiveFileFlowchart, isActiveFilePdf]
  );

  const activeFileLabels = useMemo(
    () =>
      activeFile && !isFlowchartFile(activeFile.name) && !isPdfFile(activeFile.name)
        ? extractNoteLabels(activeFile.content ?? '')
        : [],
    [activeFile]
  );

  const activeFileBacklinksCount = useMemo(() => {
    if (!activeFile || isFlowchartFile(activeFile.name) || isPdfFile(activeFile.name)) return 0;
    return computeBacklinks(activeFile, nodes).reduce(
      (sum, entry) => sum + entry.occurrences.length,
      0
    );
  }, [activeFile, nodes]);

  const allWorkspaceLabels = useMemo(() => {
    const seen = new Map<string, string>();
    for (const node of nodes) {
      if (node.type !== 'file' || isFlowchartFile(node.name) || isPdfFile(node.name)) continue;
      for (const label of extractNoteLabels(node.content ?? '')) {
        const key = label.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, label);
        }
      }
    }
    if (!seen.has(TEMPLATE_LABEL)) {
      seen.set(TEMPLATE_LABEL, TEMPLATE_LABEL);
    }
    return Array.from(seen.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [nodes]);

  const templateNotes = useMemo(
    () =>
      nodes
        .filter(isTemplateNote)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
    [nodes]
  );

  const visiblePaneFileIds = useMemo(() => {
    const set = new Set<string>();
    const count = getPaneCount(paneLayout);
    for (let i = 0; i < count; i++) {
      const id = paneFileIds[i];
      if (id) set.add(id);
    }
    return set;
  }, [paneLayout, paneFileIds]);

  const openFileInPane = useCallback((paneIndex: number, fileId: string | null) => {
    setPaneFileIds((prev) => {
      const next = [...prev];
      next[paneIndex] = fileId;
      return next;
    });
    setActivePaneIndex(paneIndex);
    setCursorPos(0);
    setMindmapOpen(false);
    if (fileId) {
      setOpenTabIds((prev) => (prev.includes(fileId) ? prev : [...prev, fileId]));
    }
  }, []);

  const openFile = useCallback(
    (fileId: string) => {
      openFileInPane(activePaneIndexRef.current, fileId);
    },
    [openFileInPane]
  );

  const handleDropFileToSplit = useCallback(
    (fileId: string, layout: PaneLayout, targetPaneIndex: number) => {
      if (layout === paneLayoutRef.current) {
        openFileInPane(targetPaneIndex, fileId);
        return;
      }

      if (layout === 'vertical' || layout === 'horizontal') {
        setPaneFileIds((prev) => {
          const next = [...prev];
          const existing = prev[activePaneIndexRef.current] ?? prev[0] ?? null;
          const otherIdx = targetPaneIndex === 0 ? 1 : 0;
          next[otherIdx] = existing;
          next[targetPaneIndex] = fileId;
          return next;
        });
        setPaneLayout(layout);
        setActivePaneIndex(targetPaneIndex);
        setCursorPos(0);
        setMindmapOpen(false);
        setOpenTabIds((prev) => (prev.includes(fileId) ? prev : [...prev, fileId]));
        return;
      }

      openFileInPane(targetPaneIndex, fileId);
    },
    [openFileInPane]
  );

  const handleOpenNoteFromFlowchart = useCallback(
    (fileId: string, sourcePaneIndex: number) => {
      if (paneLayout === 'single') {
        openFileInPane(0, fileId);
        return;
      }
      const count = getPaneCount(paneLayout);
      const alreadyOpenIdx = paneFileIds.slice(0, count).indexOf(fileId);
      if (alreadyOpenIdx !== -1) {
        setActivePaneIndex(alreadyOpenIdx);
        setCursorPos(0);
        return;
      }
      // Open in an adjacent pane so the flowchart stays visible side-by-side
      const emptyIdx = paneFileIds.slice(0, count).findIndex((id, i) => i !== sourcePaneIndex && id === null);
      const targetIdx = emptyIdx !== -1 ? emptyIdx : (sourcePaneIndex + 1) % count;
      openFileInPane(targetIdx, fileId);
    },
    [paneLayout, paneFileIds, openFileInPane]
  );

  const handleFocusPane = useCallback((paneIndex: number) => {
    setActivePaneIndex(paneIndex);
    setCursorPos(0);
  }, []);

  const handleChangePaneLayout = useCallback(
    (nextLayout: PaneLayout) => {
      const nextCount = getPaneCount(nextLayout);
      setMindmapOpen(false);

      if (nextLayout === 'single') {
        setPaneFileIds((prev) => {
          const curIdx = activePaneIndexRef.current;
          if (curIdx === 0) return prev;
          const next = [...prev];
          const chosen = next[curIdx];
          next[curIdx] = next[0];
          next[0] = chosen;
          return next;
        });
        setActivePaneIndex(0);
        setPaneLayout('single');
        return;
      }

      setPaneFileIds((prev) => {
        const filled = fillPaneSlots(prev, nextCount, nodes, openTabIds);
        const surfaced = filled
          .slice(0, nextCount)
          .filter((id): id is string => Boolean(id));
        if (surfaced.length > 0) {
          setOpenTabIds((tabs) => {
            const merged = [...tabs];
            for (const id of surfaced) {
              if (!merged.includes(id)) merged.push(id);
            }
            return merged;
          });
        }
        return filled;
      });

      setActivePaneIndex((prev) => (prev >= nextCount ? nextCount - 1 : prev));
      setPaneLayout(nextLayout);
    },
    [nodes, openTabIds]
  );

  const handleMaximizePane = useCallback((paneIndex: number) => {
    setPaneFileIds((prev) => {
      if (paneIndex === 0) return prev;
      const next = [...prev];
      const chosen = next[paneIndex];
      next[paneIndex] = next[0];
      next[0] = chosen;
      return next;
    });
    setActivePaneIndex(0);
    setPaneLayout('single');
  }, []);

  const handleClosePane = useCallback(
    (paneIndex: number) => {
      if (paneLayout === 'vertical' || paneLayout === 'horizontal') {
        const remainingIndex = paneIndex === 0 ? 1 : 0;
        setPaneFileIds((prev) => {
          const next = [...prev];
          const keeper = next[remainingIndex];
          next[remainingIndex] = next[0];
          next[0] = keeper;
          return next;
        });
        setActivePaneIndex(0);
        setPaneLayout('single');
        return;
      }

      if (paneLayout === 'grid') {
        setPaneFileIds((prev) => {
          const next = [...prev];
          next[paneIndex] = null;
          return next;
        });
        if (activePaneIndexRef.current === paneIndex) {
          setCursorPos(0);
        }
      }
    },
    [paneLayout]
  );

  const handleOpenInSplitPane = useCallback(
    (fileId: string) => {
      setMindmapOpen(false);
      setOpenTabIds((prev) => (prev.includes(fileId) ? prev : [...prev, fileId]));

      if (paneLayout === 'single') {
        setPaneFileIds((prev) => {
          const next = normalizePaneSlots(prev);
          next[1] = fileId;
          return next;
        });
        setPaneLayout('vertical');
        setActivePaneIndex(1);
        setCursorPos(0);
        return;
      }

      const count = getPaneCount(paneLayout);
      const existingVisibleIdx = paneFileIds.slice(0, count).indexOf(fileId);
      if (existingVisibleIdx !== -1) {
        setActivePaneIndex(existingVisibleIdx);
        setCursorPos(0);
        return;
      }

      const emptyIdx = paneFileIds.slice(0, count).findIndex((id) => id === null);
      if (emptyIdx !== -1) {
        openFileInPane(emptyIdx, fileId);
        return;
      }

      if (paneLayout === 'vertical' || paneLayout === 'horizontal') {
        setPaneFileIds((prev) => {
          const next = normalizePaneSlots(prev);
          next[2] = fileId;
          return next;
        });
        setPaneLayout('grid');
        setActivePaneIndex(2);
        setCursorPos(0);
        return;
      }

      const targetIdx = (activePaneIndexRef.current + 1) % 4;
      openFileInPane(targetIdx, fileId);
    },
    [paneLayout, paneFileIds, openFileInPane]
  );

  const handleToggleMindmap = useCallback(() => {
    setMindmapOpen((prev) => {
      const next = !prev;
      if (next) {
        if (activeLabelFilter && mindmapSelectedLabels.length === 0) {
          setMindmapSelectedLabels([activeLabelFilter]);
        }
      }
      return next;
    });
  }, [activeLabelFilter, mindmapSelectedLabels.length]);

  const closeTab = useCallback((fileId: string) => {
    setOpenTabIds((prev) => {
      const idx = prev.indexOf(fileId);
      const next = prev.filter((id) => id !== fileId);
      const fallback = next[Math.min(idx, next.length - 1)] ?? null;

      setPaneFileIds((panes) =>
        panes.map((paneId, i) => {
          if (paneId !== fileId) return paneId;
          return i === activePaneIndexRef.current ? fallback : null;
        })
      );

      return next;
    });
  }, []);

  // Write active content to disk (Electron native FS, Browser File System Access, or browser workspace)
  const flushSaveFile = useCallback(
    async (fileId: string, contentToSave: string) => {
      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.writeFile(fileId, contentToSave);
          setDirtyFileIds((prev) => {
            const next = new Set(prev);
            next.delete(fileId);
            return next;
          });
        } catch (err) {
          showNotice(
            'Could not save to local disk',
            'error',
            err instanceof Error ? err.message : 'Check write permissions for this folder.'
          );
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          await writeFileToDisk(diskRootHandle, fileId, contentToSave);
          setDirtyFileIds((prev) => {
            const next = new Set(prev);
            next.delete(fileId);
            return next;
          });
        } catch (err) {
          showNotice(
            'Could not save to local disk',
            'error',
            err instanceof Error ? err.message : 'Check write permissions for this folder.'
          );
        }
      } else {
        setDirtyFileIds((prev) => {
          const next = new Set(prev);
          next.delete(fileId);
          return next;
        });
      }
    },
    [storageSource, diskRootHandle, showNotice]
  );

  // Hydrate workspace from Electron main process payload
  const applyDesktopWorkspace = useCallback(
    (payload: DesktopWorkspacePayload, silent = false) => {
      setDiskRootHandle(null);
      setLocalFolderName(payload.folderName);
      setStorageSource('electron');
      setNodes(payload.nodes);
      setDirtyFileIds(new Set());
      historyRef.current.clear();

      const topFolders = payload.nodes
        .filter((n) => n.type === 'folder' && n.parentId === null)
        .map((n) => n.id);
      setExpandedFolders(new Set(topFolders));

      const targetFile =
        (payload.activeFileId &&
          payload.nodes.find((n) => n.type === 'file' && n.id === payload.activeFileId)) ||
        payload.nodes.find((n) => n.type === 'file') ||
        null;

      if (targetFile) {
        const count = getPaneCount(paneLayout);
        const reset = fillPaneSlots(
          [targetFile.id, null, null, null],
          count,
          payload.nodes,
          [targetFile.id]
        );
        const visibleTabs = Array.from(
          new Set(reset.slice(0, count).filter((id): id is string => Boolean(id)))
        );
        setOpenTabIds(visibleTabs.length > 0 ? visibleTabs : [targetFile.id]);
        setPaneFileIds(reset);
        setActivePaneIndex(0);
      } else {
        setOpenTabIds([]);
        setPaneFileIds([null, null, null, null]);
        setActivePaneIndex(0);
      }

      if (!silent) {
        const fileCount = payload.nodes.filter((n) => n.type === 'file').length;
        showNotice(
          `Opened "${payload.folderName}"`,
          'success',
          `Loaded ${fileCount} local Markdown ${fileCount === 1 ? 'file' : 'files'}. Edits save directly to disk.`
        );
      }
    },
    [paneLayout, showNotice]
  );

  // Electron desktop startup: restore last folder or Explorer-launched .md file & subscribe to Explorer opens
  useEffect(() => {
    const desktopApi = window.micaDesktop;
    if (!desktopApi) return;

    desktopApi
      .getInitialWorkspace()
      .then((payload) => {
        if (payload) {
          applyDesktopWorkspace(payload, true);
        }
      })
      .catch(() => {});

    const unsubOpen = desktopApi.onOpenFileWorkspace((payload) => {
      applyDesktopWorkspace(payload, false);
    });

    return () => {
      unsubOpen();
    };
  }, [applyDesktopWorkspace]);

  // Keep latest refs for auto-save flush when closing the Electron window
  const latestStateRef = useRef({ nodes, dirtyFileIds, storageSource });
  latestStateRef.current = { nodes, dirtyFileIds, storageSource };

  useEffect(() => {
    const desktopApi = window.micaDesktop;
    if (!desktopApi) return;

    const unsubClose = desktopApi.onBeforeClose(async () => {
      saveTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      saveTimersRef.current.clear();
      const { nodes: curNodes, dirtyFileIds: curDirty, storageSource: curSource } =
        latestStateRef.current;

      if (curSource === 'electron' && curDirty.size > 0) {
        const tasks: Promise<unknown>[] = [];
        curDirty.forEach((fileId) => {
          const found = curNodes.find((n) => n.id === fileId && n.type === 'file');
          // Never write empty string text over a binary PDF file on close
          if (found && !isPdfFile(found.name)) {
            tasks.push(desktopApi.writeFile(found.id, found.content ?? '').catch(() => {}));
          }
        });
        await Promise.all(tasks);
      }
      desktopApi.confirmCloseReady();
    });

    return () => {
      unsubClose();
    };
  }, []);

  const handlePdfStatsChange = useCallback((fileId: string, stats: PdfDocumentStats) => {
    setPdfStatsMap((prev) => {
      const existing = prev[fileId];
      if (
        existing &&
        existing.pageCount === stats.pageCount &&
        existing.annotationCount === stats.annotationCount &&
        existing.commentCount === stats.commentCount
      ) {
        return prev;
      }
      return { ...prev, [fileId]: stats };
    });
  }, []);

  const handlePdfBytesChanged = useCallback(
    async (fileId: string, bytes: Uint8Array, stats: PdfDocumentStats) => {
      handlePdfStatsChange(fileId, stats);
      setNodes((prev) =>
        prev.map((n) => (n.id === fileId ? { ...n, updatedAt: Date.now() } : n))
      );

      if (storageSource === 'electron' && window.micaDesktop?.writeBinaryFile) {
        try {
          await window.micaDesktop.writeBinaryFile(fileId, uint8ToBase64(bytes));
        } catch (err) {
          showNotice(
            'Could not save PDF to local disk',
            'error',
            err instanceof Error ? err.message : 'Check write permissions for this folder.'
          );
          return;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          await writeFileToDisk(diskRootHandle, fileId, bytes);
        } catch (err) {
          showNotice(
            'Could not save PDF to local disk',
            'error',
            err instanceof Error ? err.message : 'Check write permissions for this folder.'
          );
          return;
        }
      }

      setDirtyFileIds((prev) => {
        if (!prev.has(fileId)) return prev;
        const next = new Set(prev);
        next.delete(fileId);
        return next;
      });
    },
    [handlePdfStatsChange, storageSource, diskRootHandle, showNotice]
  );

  const handlePdfNotify = useCallback(
    (title: string, detail?: string, tone: ToastNotice['tone'] = 'info') => {
      showNotice(title, tone, detail);
    },
    [showNotice]
  );

  const handleSaveNow = useCallback(async () => {
    if (!activeFile) return;
    const existingTimer = saveTimersRef.current.get(activeFile.id);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      saveTimersRef.current.delete(activeFile.id);
    }
    if (isPdfFile(activeFile.name)) {
      const bytes = await resolvePdfBytes(activeFile.id, {
        binaryUrl: activeFile.binaryUrl,
        isElectron: storageSource === 'electron',
      });
      if (!bytes) {
        showNotice(`Could not read ${activeFile.name}`, 'error');
        return;
      }
      try {
        if (storageSource === 'electron' && window.micaDesktop?.writeBinaryFile) {
          await window.micaDesktop.writeBinaryFile(activeFile.id, uint8ToBase64(bytes));
        } else if (storageSource === 'disk' && diskRootHandle) {
          await writeFileToDisk(diskRootHandle, activeFile.id, bytes);
        }
        setDirtyFileIds((prev) => {
          if (!prev.has(activeFile.id)) return prev;
          const next = new Set(prev);
          next.delete(activeFile.id);
          return next;
        });
        showNotice(`Saved ${activeFile.name}`, 'success');
      } catch (err) {
        showNotice(
          `Could not save ${activeFile.name}`,
          'error',
          err instanceof Error ? err.message : undefined
        );
      }
      return;
    }
    flushSaveFile(activeFile.id, activeFile.content ?? '');
    showNotice(`Saved ${activeFile.name}`, 'success');
  }, [activeFile, storageSource, diskRootHandle, flushSaveFile, showNotice]);

  useEffect(() => {
    const onSaveKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveNow();
      }
    };
    window.addEventListener('keydown', onSaveKey);
    return () => window.removeEventListener('keydown', onSaveKey);
  }, [handleSaveNow]);

  // Update any file content + push Undo history + per-file debounced disk save
  const updateFileContent = useCallback(
    (fileId: string, nextContent: string, recordHistory = true) => {
      const targetNode = nodesMap.get(fileId);
      if (!targetNode || targetNode.type !== 'file') return;
      const prevContent = targetNode.content ?? '';
      if (nextContent === prevContent) return;

      if (recordHistory) {
        const entry = historyRef.current.get(fileId) ?? { past: [], future: [] };
        entry.past = [...entry.past.slice(-60), prevContent];
        entry.future = [];
        historyRef.current.set(fileId, entry);
        forceHistoryTick((n) => n + 1);
      }

      setNodes((prev) =>
        prev.map((n) =>
          n.id === fileId ? { ...n, content: nextContent, updatedAt: Date.now() } : n
        )
      );

      setDirtyFileIds((prev) => {
        if (prev.has(fileId)) return prev;
        const next = new Set(prev);
        next.add(fileId);
        return next;
      });

      const existingTimer = saveTimersRef.current.get(fileId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }
      const nextTimer = window.setTimeout(() => {
        saveTimersRef.current.delete(fileId);
        flushSaveFile(fileId, nextContent);
      }, 650);
      saveTimersRef.current.set(fileId, nextTimer);
    },
    [nodesMap, flushSaveFile]
  );

  const updateActiveContent = useCallback(
    (nextContent: string, recordHistory = true) => {
      if (!activeFile) return;
      updateFileContent(activeFile.id, nextContent, recordHistory);
    },
    [activeFile, updateFileContent]
  );

  const handleUpdateActiveLabels = useCallback(
    (nextLabels: string[]) => {
      if (!activeFile) return;
      const nextContent = setMarkdownLabels(activeFile.content ?? '', nextLabels);
      updateActiveContent(nextContent, true);
    },
    [activeFile, updateActiveContent]
  );

  const handleMarkActiveAsTemplate = useCallback(() => {
    if (!activeFile) return;
    const currentLabels = extractNoteLabels(activeFile.content ?? '');
    if (currentLabels.some((l) => l.toLowerCase() === TEMPLATE_LABEL)) return;
    const nextContent = setMarkdownLabels(activeFile.content ?? '', [
      ...currentLabels,
      TEMPLATE_LABEL,
    ]);
    updateActiveContent(nextContent, true);
    showNotice(
      `Marked "${getNoteStem(activeFile.name)}" as a template`,
      'success',
      'It is now available in the Templates list for other notes.'
    );
  }, [activeFile, updateActiveContent, showNotice]);

  const handleApplyTemplate = useCallback(
    (templateNode: WorkspaceNode, mode: TemplateApplyMode) => {
      if (!activeFile) return;
      const currentVal = activeFile.content ?? '';
      const sel = getActiveEditor()?.getSelection() ?? {
        start: currentVal.length,
        end: currentVal.length,
      };
      const result = applyTemplateToMarkdown(
        currentVal,
        templateNode.content ?? '',
        mode,
        sel.start,
        sel.end
      );
      updateActiveContent(result.value, true);

      window.requestAnimationFrame(() => {
        getActiveEditor()?.setSelection(result.cursorPos, result.cursorPos);
        setCursorPos(result.cursorPos);
      });

      showNotice(
        `Applied template "${getNoteStem(templateNode.name)}"`,
        'success'
      );
    },
    [activeFile, getActiveEditor, updateActiveContent, showNotice]
  );

  const handleToggleLabelFilter = useCallback((label: string) => {
    setSidebarOpen(true);
    setActiveLabelFilter((prev) =>
      prev && prev.toLowerCase() === label.toLowerCase() ? null : label
    );
  }, []);

  const handleRenameLabel = useCallback(
    async (oldLabel: string, newLabel: string) => {
      const cleanNew = newLabel.trim();
      if (!cleanNew || cleanNew.toLowerCase() === oldLabel.toLowerCase()) return;
      const oldKey = oldLabel.toLowerCase();
      const updatedFiles: Array<{ id: string; content: string }> = [];

      setNodes((prev) =>
        prev.map((n) => {
          if (n.type !== 'file') return n;
          const labels = extractNoteLabels(n.content ?? '');
          if (!labels.some((l) => l.toLowerCase() === oldKey)) return n;
          const nextLabels = labels.map((l) => (l.toLowerCase() === oldKey ? cleanNew : l));
          const nextContent = setMarkdownLabels(n.content ?? '', nextLabels);
          updatedFiles.push({ id: n.id, content: nextContent });
          return { ...n, content: nextContent, updatedAt: Date.now() };
        })
      );

      setActiveLabelFilter((prev) =>
        prev && prev.toLowerCase() === oldKey ? cleanNew : prev
      );
      setMindmapSelectedLabels((prev) => {
        if (prev.length === 0) return prev;
        const mapped = prev.map((l) => (l.toLowerCase() === oldKey ? cleanNew : l));
        const seen = new Set<string>();
        return mapped.filter((l) => {
          const k = l.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });

      for (const file of updatedFiles) {
        await flushSaveFile(file.id, file.content);
      }
    },
    [flushSaveFile]
  );

  const handleDeleteLabel = useCallback(
    async (targetLabel: string) => {
      const targetKey = targetLabel.toLowerCase();
      const updatedFiles: Array<{ id: string; content: string }> = [];

      setNodes((prev) =>
        prev.map((n) => {
          if (n.type !== 'file') return n;
          const labels = extractNoteLabels(n.content ?? '');
          if (!labels.some((l) => l.toLowerCase() === targetKey)) return n;
          const nextLabels = labels.filter((l) => l.toLowerCase() !== targetKey);
          const nextContent = setMarkdownLabels(n.content ?? '', nextLabels);
          updatedFiles.push({ id: n.id, content: nextContent });
          return { ...n, content: nextContent, updatedAt: Date.now() };
        })
      );

      setActiveLabelFilter((prev) =>
        prev && prev.toLowerCase() === targetKey ? null : prev
      );
      setMindmapSelectedLabels((prev) =>
        prev.filter((l) => l.toLowerCase() !== targetKey)
      );

      for (const file of updatedFiles) {
        await flushSaveFile(file.id, file.content);
      }
    },
    [flushSaveFile]
  );

  const handleManageNodeLabels = useCallback(
    (fileId: string) => {
      openFile(fileId);
      setLabelFocusTick((n) => n + 1);
    },
    [openFile]
  );

  const activeHistory = activeFile ? historyRef.current.get(activeFile.id) : undefined;
  const canUndo = Boolean(activeHistory && activeHistory.past.length > 0);
  const canRedo = Boolean(activeHistory && activeHistory.future.length > 0);

  const handleUndo = useCallback(() => {
    if (!activeFile) return;
    const entry = historyRef.current.get(activeFile.id);
    if (!entry || entry.past.length === 0) return;
    const previous = entry.past[entry.past.length - 1];
    entry.past = entry.past.slice(0, -1);
    entry.future = [activeFile.content ?? '', ...entry.future.slice(0, 60)];
    forceHistoryTick((n) => n + 1);
    updateActiveContent(previous, false);
  }, [activeFile, updateActiveContent]);

  const handleRedo = useCallback(() => {
    if (!activeFile) return;
    const entry = historyRef.current.get(activeFile.id);
    if (!entry || entry.future.length === 0) return;
    const nextVal = entry.future[0];
    entry.future = entry.future.slice(1);
    entry.past = [...entry.past.slice(-60), activeFile.content ?? ''];
    forceHistoryTick((n) => n + 1);
    updateActiveContent(nextVal, false);
  }, [activeFile, updateActiveContent]);

  const handleOpenLinkEditor = useCallback(() => {
    if (!activeFile) return;
    const content = activeFile.content ?? '';
    const sel = getActiveEditor()?.getSelection() ?? {
      start: content.length,
      end: content.length,
    };
    const rawSelected = content.slice(sel.start, sel.end).trim();

    let initialTitle = '';
    let initialUrl = '';
    let isEditingExisting = false;
    let selStart = sel.start;
    let selEnd = sel.end;

    const mdLinkMatch = rawSelected.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (mdLinkMatch) {
      initialTitle = mdLinkMatch[1];
      initialUrl = mdLinkMatch[2].trim();
      isEditingExisting = true;
    } else if (sel.start === sel.end) {
      // Check if cursor is resting inside an existing [title](url) on the current line
      const lineStart = content.lastIndexOf('\n', sel.start - 1) + 1;
      const nextNl = content.indexOf('\n', sel.start);
      const lineEnd = nextNl === -1 ? content.length : nextNl;
      const lineText = content.slice(lineStart, lineEnd);
      const relCursor = sel.start - lineStart;
      const linkRegex = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(lineText)) !== null) {
        if (relCursor >= m.index && relCursor <= m.index + m[0].length) {
          initialTitle = m[1];
          initialUrl = m[2].trim();
          isEditingExisting = true;
          selStart = lineStart + m.index;
          selEnd = selStart + m[0].length;
          break;
        }
      }
    } else if (rawSelected) {
      if (looksLikeUrl(rawSelected)) {
        initialUrl = rawSelected;
      } else {
        initialTitle = rawSelected;
      }
    }

    setLinkModalState({
      open: true,
      initialTitle,
      initialUrl,
      isEditingExisting,
      selStart,
      selEnd,
    });
  }, [activeFile]);

  const handleInsertLink = useCallback(
    ({ title, url }: LinkInsertPayload) => {
      if (!activeFile || !linkModalState) return;
      const content = activeFile.content ?? '';
      const { selStart, selEnd } = linkModalState;
      const before = content.slice(0, selStart);
      const after = content.slice(selEnd);

      const safeTitle = title.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      const insertion = `[${safeTitle}](${url})`;
      const nextContent = before + insertion + after;
      const nextCursor = before.length + insertion.length;

      setLinkModalState(null);
      updateActiveContent(nextContent, true);

      window.requestAnimationFrame(() => {
        getActiveEditor()?.setSelection(nextCursor, nextCursor);
        setCursorPos(nextCursor);
      });
    },
    [activeFile, linkModalState, updateActiveContent, getActiveEditor]
  );

  const handleOpenNoteLinkDialog = useCallback(() => {
    if (!activeFile) return;
    const content = activeFile.content ?? '';
    const sel = getActiveEditor()?.getSelection() ?? {
      start: content.length,
      end: content.length,
    };
    const rawSelected = content.slice(sel.start, sel.end).trim();
    const wikiMatch = rawSelected.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);

    setNoteLinkModalState({
      open: true,
      initialTarget: wikiMatch ? wikiMatch[1].trim() : rawSelected,
      initialAlias: wikiMatch?.[2]?.trim() ?? '',
      selStart: sel.start,
      selEnd: sel.end,
    });
  }, [activeFile]);

  const handleInsertNoteLink = useCallback(
    ({ target, alias }: NoteLinkInsertPayload) => {
      if (!activeFile || !noteLinkModalState) return;
      const content = activeFile.content ?? '';
      const { selStart, selEnd } = noteLinkModalState;
      const before = content.slice(0, selStart);
      const after = content.slice(selEnd);

      const insertion = alias ? `[[${target}|${alias}]]` : `[[${target}]]`;
      const nextContent = before + insertion + after;
      const nextCursor = before.length + insertion.length;

      setNoteLinkModalState(null);
      updateActiveContent(nextContent, true);

      window.requestAnimationFrame(() => {
        getActiveEditor()?.setSelection(nextCursor, nextCursor);
        setCursorPos(nextCursor);
      });
    },
    [activeFile, noteLinkModalState, updateActiveContent, getActiveEditor]
  );

  const handleJumpToNoteLine = useCallback(
    (fileId: string, line: number) => {
      openFile(fileId);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          getActiveEditor()?.scrollToLine(line);
        });
      });
    },
    [openFile, getActiveEditor]
  );

  const handleLinkUnlinkedMention = useCallback(
    async (mention: UnlinkedMentionEntry) => {
      if (!activeFile) return;
      const sourceNode = nodesMap.get(mention.sourceFile.id);
      if (!sourceNode || sourceNode.type !== 'file') return;
      const sourceText = sourceNode.content ?? '';
      if (sourceText.slice(mention.from, mention.to) !== mention.matchedText) return;

      const targetStem = getNoteStem(activeFile.name);
      const replacement =
        mention.matchedText === targetStem
          ? `[[${targetStem}]]`
          : `[[${targetStem}|${mention.matchedText}]]`;
      const nextContent =
        sourceText.slice(0, mention.from) + replacement + sourceText.slice(mention.to);

      setNodes((prev) =>
        prev.map((n) =>
          n.id === sourceNode.id ? { ...n, content: nextContent, updatedAt: Date.now() } : n
        )
      );
      await flushSaveFile(sourceNode.id, nextContent);
      showNotice(`Linked mention in "${sourceNode.name}"`, 'success');
    },
    [activeFile, nodesMap, flushSaveFile, showNotice]
  );

  const handleFormatAction = useCallback(
    (action: FormatAction, option?: string) => {
      if (!activeFile) return;
      if (action === 'link') {
        handleOpenLinkEditor();
        return;
      }
      const currentVal = activeFile.content ?? '';
      const sel = getActiveEditor()?.getSelection() ?? {
        start: currentVal.length,
        end: currentVal.length,
      };

      const result = applyMarkdownFormat(currentVal, sel.start, sel.end, action, option);
      updateActiveContent(result.value, true);

      const nextSelStart =
        action === 'table' && viewMode === 'live'
          ? result.value.length - (currentVal.length - sel.end)
          : result.selectionStart;
      const nextSelEnd =
        action === 'table' && viewMode === 'live' ? nextSelStart : result.selectionEnd;

      window.requestAnimationFrame(() => {
        getActiveEditor()?.setSelection(nextSelStart, nextSelEnd);
        setCursorPos(nextSelStart);
      });
    },
    [activeFile, handleOpenLinkEditor, updateActiveContent, viewMode, getActiveEditor]
  );

  const handleOpenMathEditor = useCallback(() => {
    if (!activeFile) return;
    const content = activeFile.content ?? '';
    const sel = getActiveEditor()?.getSelection() ?? {
      start: content.length,
      end: content.length,
    };
    const rawSelected = content.slice(sel.start, sel.end).trim();

    let initialLatex = '';
    let initialDisplayMode = false;

    if (rawSelected.startsWith('$$') && rawSelected.endsWith('$$') && rawSelected.length > 4) {
      initialLatex = rawSelected.slice(2, -2).trim();
      initialDisplayMode = true;
    } else if (rawSelected.startsWith('$') && rawSelected.endsWith('$') && rawSelected.length > 2) {
      initialLatex = rawSelected.slice(1, -1).trim();
      initialDisplayMode = false;
    } else if (rawSelected) {
      initialLatex = rawSelected;
    }

    setMathModalState({
      open: true,
      initialLatex,
      initialDisplayMode,
      selStart: sel.start,
      selEnd: sel.end,
    });
  }, [activeFile, getActiveEditor]);

  const handleInsertMath = useCallback(
    ({ latex, displayMode }: MathInsertPayload) => {
      if (!activeFile || !mathModalState) return;
      const content = activeFile.content ?? '';
      const { selStart, selEnd } = mathModalState;
      const before = content.slice(0, selStart);
      const after = content.slice(selEnd);

      let insertion = '';
      if (displayMode) {
        const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
        const trail = after.length > 0 && !after.startsWith('\n') ? '\n\n' : '\n';
        insertion = `${lead}$$\n${latex}\n$$${trail}`;
      } else {
        insertion = `$${latex}$`;
      }

      const nextContent = before + insertion + after;
      const nextCursor = before.length + insertion.length;
      setMathModalState(null);
      updateActiveContent(nextContent, true);

      window.requestAnimationFrame(() => {
        getActiveEditor()?.setSelection(nextCursor, nextCursor);
        setCursorPos(nextCursor);
      });
    },
    [activeFile, mathModalState, updateActiveContent, getActiveEditor]
  );

  const handleOpenDatePicker = useCallback(
    (anchorRect: DOMRect) => {
      if (datePopoverState) {
        setDatePopoverState(null);
        return;
      }
      if (!activeFile) return;
      const content = activeFile.content ?? '';
      const sel = getActiveEditor()?.getSelection() ?? {
        start: content.length,
        end: content.length,
      };

      const existing = findDatesInMarkdown(content, [], { includeFrontmatter: true }).find(
        (d) => sel.start >= d.from && sel.end <= d.to
      );

      setDatePopoverState({
        fileId: activeFile.id,
        mode: existing ? 'edit' : 'insert',
        initialIsoDate: existing ? existing.isoDate : getTodayIsoDate(),
        initialFormat: existing ? existing.format : loadPreferredDateFormat(),
        selStart: existing ? existing.from : sel.start,
        selEnd: existing ? existing.to : sel.end,
        anchorRect: {
          left: anchorRect.left,
          right: anchorRect.right,
          top: anchorRect.top,
          bottom: anchorRect.bottom,
        },
      });
    },
    [datePopoverState, activeFile, getActiveEditor]
  );

  const handleInsertDate = useCallback(
    (isoDate: string, format: DateFormatStyle) => {
      if (!datePopoverState) return;
      const targetNode = nodesMap.get(datePopoverState.fileId);
      setDatePopoverState(null);
      if (!targetNode || targetNode.type !== 'file') return;

      const content = targetNode.content ?? '';
      const safeStart = Math.max(0, Math.min(datePopoverState.selStart, content.length));
      const safeEnd = Math.max(safeStart, Math.min(datePopoverState.selEnd, content.length));
      const before = content.slice(0, safeStart);
      const after = content.slice(safeEnd);

      const insertion = formatIsoDate(isoDate, format);
      const nextContent = before + insertion + after;
      const nextCursor = before.length + insertion.length;

      updateFileContent(targetNode.id, nextContent, true);

      if (activeFile?.id === targetNode.id) {
        window.requestAnimationFrame(() => {
          getActiveEditor()?.setSelection(nextCursor, nextCursor);
          setCursorPos(nextCursor);
        });
      }
    },
    [datePopoverState, nodesMap, updateFileContent, activeFile?.id, getActiveEditor]
  );

  // Generate unique name in target folder
  const getUniquePath = useCallback(
    (parentId: string | null, desiredName: string, type: 'file' | 'flowchart' | 'folder') => {
      const normalized =
        type === 'file'
          ? ensureMarkdownExtension(desiredName)
          : type === 'flowchart'
          ? ensureFlowchartExtension(desiredName)
          : sanitizeName(desiredName) || 'New Folder';
      const existingIds = new Set(nodes.map((n) => n.id.toLowerCase()));

      let candidate = normalized;
      let counter = 2;
      while (existingIds.has(joinPath(parentId, candidate).toLowerCase())) {
        if (type === 'file' || type === 'flowchart') {
          const { stem, ext } = splitFileNameAndExt(normalized);
          const fallbackExt = type === 'flowchart' ? '.flow' : '.md';
          candidate = `${stem} (${counter})${ext || fallbackExt}`;
        } else {
          candidate = `${normalized} (${counter})`;
        }
        counter++;
      }

      return { name: candidate, id: joinPath(parentId, candidate) };
    },
    [nodes]
  );

  const handleCreateNode = useCallback(
    async (
      type: 'file' | 'flowchart' | 'folder',
      parentId: string | null,
      rawName: string,
      targetPaneIndex?: number
    ) => {
      const { name, id } = getUniquePath(parentId, rawName, type);
      const isFolder = type === 'folder';
      const isFlowchart = type === 'flowchart';
      const initialContent = isFolder
        ? undefined
        : isFlowchart
        ? serializeFlowchartContent({
            ...createEmptyFlowchart(stripFlowchartExtension(name)),
            id,
          })
        : `# ${name.replace(/\.(md|markdown|txt)$/i, '')}\n\n`;

      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          if (isFolder) {
            await window.micaDesktop.createFolder(id);
          } else {
            await window.micaDesktop.writeFile(id, initialContent ?? '');
          }
        } catch (err) {
          showNotice(
            `Could not create ${isFolder ? 'folder' : isFlowchart ? 'flowchart' : 'note'} on disk`,
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          if (isFolder) {
            await createFolderOnDisk(diskRootHandle, id);
          } else {
            await writeFileToDisk(diskRootHandle, id, initialContent ?? '');
          }
        } catch (err) {
          showNotice(
            `Could not create ${isFolder ? 'folder' : isFlowchart ? 'flowchart' : 'note'} on disk`,
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      const newNode: WorkspaceNode = {
        id,
        name,
        type: isFolder ? 'folder' : 'file',
        parentId,
        content: initialContent,
        updatedAt: Date.now(),
      };

      setNodes((prev) => [...prev, newNode]);

      if (parentId) {
        setExpandedFolders((prev) => new Set(prev).add(parentId));
      }

      if (!isFolder) {
        const destPane = targetPaneIndex ?? activePaneIndexRef.current;
        openFileInPane(destPane, id);
        if (!isFlowchart) {
          window.requestAnimationFrame(() => paneEditorRefs[destPane]?.current?.focus());
        }
      } else {
        setExpandedFolders((prev) => new Set(prev).add(id));
      }
    },
    [getUniquePath, storageSource, diskRootHandle, openFileInPane, paneEditorRefs, showNotice]
  );

  const handleQuickNewNote = useCallback(() => {
    const parentId = activeFile?.parentId ?? null;
    handleCreateNode('file', parentId, 'Untitled Note.md');
  }, [activeFile, handleCreateNode]);

  const handleCreateNoteInPane = useCallback(
    (paneIndex: number) => {
      const currentPaneFileId = paneFileIds[paneIndex];
      const currentPaneFile = currentPaneFileId ? nodesMap.get(currentPaneFileId) : null;
      const parentId =
        currentPaneFile && currentPaneFile.type === 'file'
          ? currentPaneFile.parentId
          : activeFile?.parentId ?? null;
      handleCreateNode('file', parentId, 'Untitled Note.md', paneIndex);
    },
    [paneFileIds, nodesMap, activeFile, handleCreateNode]
  );

  const handleCreateFlowchartInPane = useCallback(
    (paneIndex: number) => {
      const currentPaneFileId = paneFileIds[paneIndex];
      const currentPaneFile = currentPaneFileId ? nodesMap.get(currentPaneFileId) : null;
      const parentId =
        currentPaneFile && currentPaneFile.type === 'file'
          ? currentPaneFile.parentId
          : activeFile?.parentId ?? null;
      handleCreateNode('flowchart', parentId, 'Untitled Flowchart.flow', paneIndex);
    },
    [paneFileIds, nodesMap, activeFile, handleCreateNode]
  );

  const handleCreateNoteFromFlowchartShape = useCallback(
    async (
      rawTitle: string,
      shapeNotes: string | undefined,
      parentId: string | null
    ): Promise<WorkspaceNode | null> => {
      const desiredTitle = rawTitle.trim() || 'Flowchart Note';
      const { name, id } = getUniquePath(parentId, desiredTitle, 'file');
      const starterTitle = getNoteStem(name);
      const bodySection = shapeNotes?.trim() ? `${shapeNotes.trim()}\n` : '';
      const initialContent = `# ${starterTitle}\n\n${bodySection}`;

      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.writeFile(id, initialContent);
        } catch (err) {
          showNotice(
            'Could not create note on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return null;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          await writeFileToDisk(diskRootHandle, id, initialContent);
        } catch (err) {
          showNotice(
            'Could not create note on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return null;
        }
      }

      const newNode: WorkspaceNode = {
        id,
        name,
        type: 'file',
        parentId,
        content: initialContent,
        updatedAt: Date.now(),
      };

      setNodes((prev) => [...prev, newNode]);
      if (parentId) {
        setExpandedFolders((prev) => new Set(prev).add(parentId));
      }

      showNotice(
        `Created "${name}"`,
        'success',
        'Linked to flowchart shape.',
        'Open Note',
        () => handleOpenNoteFromFlowchart(id, activePaneIndexRef.current)
      );
      return newNode;
    },
    [getUniquePath, storageSource, diskRootHandle, handleOpenNoteFromFlowchart, showNotice]
  );

  const handleOpenWikiLink = useCallback(
    async (rawTarget: string, heading?: string, targetPaneIndex?: number) => {
      const destPane = targetPaneIndex ?? activePaneIndexRef.current;
      const paneFileId = paneFileIds[destPane];
      const paneFile = paneFileId ? nodesMap.get(paneFileId) : activeFile;
      const baseParentId = paneFile && paneFile.type === 'file' ? paneFile.parentId : null;

      const resolved = resolveWikiLinkTarget(rawTarget, nodes, baseParentId);
      if (resolved) {
        openFileInPane(destPane, resolved.id);
        if (heading) {
          const targetSlug = slugifyHeading(heading);
          const match = extractHeadings(resolved.content ?? '').find(
            (h) => slugifyHeading(h.text) === targetSlug
          );
          if (match) {
            window.requestAnimationFrame(() => {
              window.requestAnimationFrame(() => {
                paneEditorRefs[destPane]?.current?.scrollToLine(match.line);
              });
            });
          }
        }
        return;
      }

      const cleanTarget = normalizeWikiTarget(rawTarget);
      if (!cleanTarget) return;

      const parts = cleanTarget.split('/').map((p) => sanitizeName(p)).filter(Boolean);
      if (parts.length === 0) return;

      const rawFileName = parts[parts.length - 1];
      const folderParts = parts.slice(0, -1);

      let parentId: string | null = folderParts.length === 0 ? baseParentId : null;
      const newFolders: WorkspaceNode[] = [];

      if (folderParts.length > 0) {
        for (const folderSeg of folderParts) {
          const folderId = joinPath(parentId, folderSeg);
          const exists = nodes.some((n) => n.id.toLowerCase() === folderId.toLowerCase());
          if (!exists) {
            if (storageSource === 'electron' && window.micaDesktop) {
              try {
                await window.micaDesktop.createFolder(folderId);
              } catch {
                // ignore if already exists
              }
            } else if (storageSource === 'disk' && diskRootHandle) {
              try {
                await createFolderOnDisk(diskRootHandle, folderId);
              } catch {
                // ignore
              }
            }
            newFolders.push({
              id: folderId,
              name: folderSeg,
              type: 'folder',
              parentId,
              updatedAt: Date.now(),
            });
          }
          parentId = folderId;
        }
      }

      const fileName = ensureMarkdownExtension(rawFileName);
      const fileId = joinPath(parentId, fileName);
      const starterTitle = getNoteStem(fileName);
      const initialContent = `# ${starterTitle}\n\n`;

      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.writeFile(fileId, initialContent);
        } catch (err) {
          showNotice(
            'Could not create linked note on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          await writeFileToDisk(diskRootHandle, fileId, initialContent);
        } catch (err) {
          showNotice(
            'Could not create linked note on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      const newFile: WorkspaceNode = {
        id: fileId,
        name: fileName,
        type: 'file',
        parentId,
        content: initialContent,
        updatedAt: Date.now(),
      };

      setNodes((prev) => [...prev, ...newFolders, newFile]);
      if (parentId) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          newFolders.forEach((f) => next.add(f.id));
          next.add(parentId!);
          return next;
        });
      }
      openFileInPane(destPane, fileId);
      showNotice(`Created "${fileName}"`, 'success');
      window.requestAnimationFrame(() => paneEditorRefs[destPane]?.current?.focus());
    },
    [
      nodes,
      nodesMap,
      paneFileIds,
      activeFile,
      openFileInPane,
      paneEditorRefs,
      storageSource,
      diskRootHandle,
      showNotice,
    ]
  );

  const handleRenameNode = useCallback(
    async (nodeId: string, rawNewName: string) => {
      const target = nodesMap.get(nodeId);
      if (!target) return;

      const targetIsFlowchart = target.type === 'file' && isFlowchartFile(target.name);
      const targetIsPdf = target.type === 'file' && isPdfFile(target.name);
      const cleanName =
        target.type === 'file'
          ? targetIsFlowchart
            ? ensureFlowchartExtension(rawNewName)
            : targetIsPdf
            ? ensurePdfExtension(rawNewName)
            : ensureMarkdownExtension(rawNewName)
          : sanitizeName(rawNewName) || target.name;
      if (cleanName === target.name) return;

      const newId = joinPath(target.parentId, cleanName);
      if (nodes.some((n) => n.id.toLowerCase() === newId.toLowerCase() && n.id !== nodeId)) {
        showNotice(`"${cleanName}" already exists in this folder.`, 'warning');
        return;
      }

      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.moveEntry(nodeId, newId);
        } catch (err) {
          showNotice(
            'Could not rename on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          if (target.type === 'file') {
            if (targetIsPdf) {
              const bytes = await resolvePdfBytes(nodeId, { binaryUrl: target.binaryUrl });
              await moveFileOnDisk(diskRootHandle, nodeId, newId, bytes ?? new Uint8Array());
            } else {
              await moveFileOnDisk(diskRootHandle, nodeId, newId, target.content ?? '');
            }
          } else {
            await moveFolderOnDisk(diskRootHandle, nodeId, newId, nodes);
          }
        } catch (err) {
          showNotice(
            'Could not rename on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      clearSaveTimersForTarget(nodeId, target.type === 'folder');

      if (targetIsPdf || target.type === 'folder') {
        await movePdfBytes(nodeId, newId, target.type === 'folder');
      }

      const oldPrefix = `${nodeId}/`;
      const updatedLinkFiles: Array<{ id: string; content: string }> = [];

      const nextNodes = nodes.map((n) => {
        if (n.id === nodeId) {
          return { ...n, id: newId, name: cleanName, updatedAt: Date.now() };
        }
        let updatedNode = n;
        if (target.type === 'folder' && n.id.startsWith(oldPrefix)) {
          const updatedId = newId + n.id.slice(nodeId.length);
          const updatedParent =
            n.parentId === nodeId
              ? newId
              : n.parentId && n.parentId.startsWith(oldPrefix)
              ? newId + n.parentId.slice(nodeId.length)
              : n.parentId;
          updatedNode = { ...n, id: updatedId, parentId: updatedParent };
        }

        if (updatedNode.type === 'file' && updatedNode.id !== newId && !isPdfFile(updatedNode.name)) {
          if (isFlowchartFile(updatedNode.name)) {
            if (!targetIsFlowchart && !targetIsPdf) {
              const { content: rewrittenFlow, changed } =
                rewriteFlowchartFileContentLinkedNoteIds(
                  updatedNode.content ?? '',
                  updatedNode.id,
                  updatedNode.name,
                  nodeId,
                  newId,
                  target.type === 'folder'
                );
              if (changed) {
                updatedLinkFiles.push({ id: updatedNode.id, content: rewrittenFlow });
                return { ...updatedNode, content: rewrittenFlow, updatedAt: Date.now() };
              }
            }
          } else if (target.type === 'file' && !targetIsFlowchart) {
            const currentText = updatedNode.content ?? '';
            const rewritten = rewriteWikiLinksForRename(
              currentText,
              target,
              cleanName,
              newId,
              nodes,
              updatedNode.parentId
            );
            if (rewritten !== currentText) {
              updatedLinkFiles.push({ id: updatedNode.id, content: rewritten });
              return { ...updatedNode, content: rewritten, updatedAt: Date.now() };
            }
          }
        }
        return updatedNode;
      });

      setNodes(nextNodes);

      for (const file of updatedLinkFiles) {
        await flushSaveFile(file.id, file.content);
      }

      // Update open tabs, active file, expanded folders
      setOpenTabIds((prev) =>
        prev.map((tabId) => {
          if (tabId === nodeId) return newId;
          if (target.type === 'folder' && tabId.startsWith(oldPrefix)) {
            return newId + tabId.slice(nodeId.length);
          }
          return tabId;
        })
      );

      setPaneFileIds((prev) =>
        prev.map((paneId) => {
          if (!paneId) return paneId;
          if (paneId === nodeId) return newId;
          if (target.type === 'folder' && paneId.startsWith(oldPrefix)) {
            return newId + paneId.slice(nodeId.length);
          }
          return paneId;
        })
      );

      if (target.type === 'folder') {
        setExpandedFolders((prev) => {
          const next = new Set<string>();
          prev.forEach((f) => {
            if (f === nodeId) next.add(newId);
            else if (f.startsWith(oldPrefix)) next.add(newId + f.slice(nodeId.length));
            else next.add(f);
          });
          return next;
        });
      }
    },
    [nodesMap, nodes, storageSource, diskRootHandle, flushSaveFile, showNotice, clearSaveTimersForTarget]
  );

  const handleMoveNode = useCallback(
    async (sourceId: string, targetFolderId: string | null) => {
      const source = nodesMap.get(sourceId);
      if (!source) return;
      if (source.parentId === targetFolderId) return;
      if (source.type === 'folder' && targetFolderId && (targetFolderId === sourceId || targetFolderId.startsWith(`${sourceId}/`))) {
        showNotice('Cannot move a folder inside itself.', 'warning');
        return;
      }

      const newId = joinPath(targetFolderId, source.name);
      if (nodes.some((n) => n.id.toLowerCase() === newId.toLowerCase())) {
        showNotice(`An item named "${source.name}" already exists in the destination folder.`, 'warning');
        return;
      }

      if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.moveEntry(sourceId, newId);
        } catch (err) {
          showNotice(
            'Could not move item on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      const sourceIsPdf = source.type === 'file' && isPdfFile(source.name);
      if (storageSource === 'disk' && diskRootHandle) {
        try {
          if (source.type === 'file') {
            if (sourceIsPdf) {
              const bytes = await resolvePdfBytes(sourceId, { binaryUrl: source.binaryUrl });
              await moveFileOnDisk(diskRootHandle, sourceId, newId, bytes ?? new Uint8Array());
            } else {
              await moveFileOnDisk(diskRootHandle, sourceId, newId, source.content ?? '');
            }
          } else {
            await moveFolderOnDisk(diskRootHandle, sourceId, newId, nodes);
          }
        } catch (err) {
          showNotice(
            'Could not move item on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      clearSaveTimersForTarget(sourceId, source.type === 'folder');

      if (sourceIsPdf || source.type === 'folder') {
        await movePdfBytes(sourceId, newId, source.type === 'folder');
      }

      const oldPrefix = `${sourceId}/`;
      const sourceIsFlowchart = source.type === 'file' && isFlowchartFile(source.name);
      const updatedFlowFiles: Array<{ id: string; content: string }> = [];

      const nextNodes = nodes.map((n) => {
        if (n.id === sourceId) {
          return { ...n, id: newId, parentId: targetFolderId, updatedAt: Date.now() };
        }
        let updatedNode = n;
        if (source.type === 'folder' && n.id.startsWith(oldPrefix)) {
          const updatedId = newId + n.id.slice(sourceId.length);
          const updatedParent =
            n.parentId === sourceId
              ? newId
              : n.parentId && n.parentId.startsWith(oldPrefix)
              ? newId + n.parentId.slice(sourceId.length)
              : n.parentId;
          updatedNode = { ...n, id: updatedId, parentId: updatedParent };
        }

        if (
          !sourceIsFlowchart &&
          !sourceIsPdf &&
          updatedNode.type === 'file' &&
          isFlowchartFile(updatedNode.name)
        ) {
          const { content: rewrittenFlow, changed } = rewriteFlowchartFileContentLinkedNoteIds(
            updatedNode.content ?? '',
            updatedNode.id,
            updatedNode.name,
            sourceId,
            newId,
            source.type === 'folder'
          );
          if (changed) {
            updatedFlowFiles.push({ id: updatedNode.id, content: rewrittenFlow });
            return { ...updatedNode, content: rewrittenFlow, updatedAt: Date.now() };
          }
        }

        return updatedNode;
      });

      setNodes(nextNodes);

      for (const file of updatedFlowFiles) {
        await flushSaveFile(file.id, file.content);
      }

      setOpenTabIds((prev) =>
        prev.map((tabId) => {
          if (tabId === sourceId) return newId;
          if (source.type === 'folder' && tabId.startsWith(oldPrefix)) {
            return newId + tabId.slice(sourceId.length);
          }
          return tabId;
        })
      );

      setPaneFileIds((prev) =>
        prev.map((paneId) => {
          if (!paneId) return paneId;
          if (paneId === sourceId) return newId;
          if (source.type === 'folder' && paneId.startsWith(oldPrefix)) {
            return newId + paneId.slice(sourceId.length);
          }
          return paneId;
        })
      );

      if (targetFolderId) {
        setExpandedFolders((prev) => new Set(prev).add(targetFolderId));
      }

      const destLabel = targetFolderId ? getBaseName(targetFolderId) : localFolderName || 'Root';
      showNotice(`Moved "${source.name}" to ${destLabel}`, 'success');
    },
    [nodesMap, nodes, storageSource, diskRootHandle, flushSaveFile, localFolderName, showNotice, clearSaveTimersForTarget]
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTargetNode) return;
    const target = deleteTargetNode;
    setDeleteTargetNode(null);

    if (storageSource === 'electron' && window.micaDesktop) {
      try {
        await window.micaDesktop.deleteEntry(target.id);
      } catch (err) {
        showNotice(
          'Could not delete from disk',
          'error',
          err instanceof Error ? err.message : undefined
        );
        return;
      }
    } else if (storageSource === 'disk' && diskRootHandle) {
      try {
        await deleteEntryOnDisk(diskRootHandle, target.id, true);
      } catch (err) {
        showNotice(
          'Could not delete from disk',
          'error',
          err instanceof Error ? err.message : undefined
        );
        return;
      }
    }

    clearSaveTimersForTarget(target.id, target.type === 'folder');

    const prefix = `${target.id}/`;
    if (target.type === 'folder') {
      await deletePdfBytesByPrefix(prefix);
    } else if (isPdfFile(target.name)) {
      await deletePdfBytes(target.id);
    }

    const isRemoved = (id: string) =>
      id === target.id || (target.type === 'folder' && id.startsWith(prefix));

    const remainingNodes = nodes.filter((n) => !isRemoved(n.id));
    setNodes(remainingNodes);

    const nextTabs = openTabIds.filter((id) => !isRemoved(id));
    const fallback =
      nextTabs[0] ?? remainingNodes.find((n) => n.type === 'file')?.id ?? null;

    setPaneFileIds((panes) =>
      panes.map((paneId, i) => {
        if (!paneId || !isRemoved(paneId)) return paneId;
        return i === activePaneIndexRef.current ? fallback : null;
      })
    );

    if (activeFileId && isRemoved(activeFileId) && fallback && !nextTabs.includes(fallback)) {
      setOpenTabIds([fallback]);
    } else {
      setOpenTabIds(nextTabs);
    }

    setDirtyFileIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      prev.forEach((id) => {
        if (isRemoved(id)) {
          next.delete(id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });

    showNotice(`Deleted "${target.name}"`, 'info');
  }, [deleteTargetNode, storageSource, diskRootHandle, nodes, openTabIds, activeFileId, showNotice, clearSaveTimersForTarget]);

  const handleTogglePin = useCallback((fileId: string) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === fileId ? { ...n, pinned: !n.pinned } : n))
    );
  }, []);

  const handleDuplicateFile = useCallback(
    async (fileId: string) => {
      const original = nodesMap.get(fileId);
      if (!original || original.type !== 'file') return;

      const originalIsFlow = isFlowchartFile(original.name);
      const originalIsPdf = isPdfFile(original.name);
      const { stem, ext } = splitFileNameAndExt(original.name);
      const fallbackExt = originalIsFlow ? '.flow' : originalIsPdf ? '.pdf' : '.md';
      let id = '';
      let name = '';
      if (originalIsPdf) {
        const existingIds = new Set(nodes.map((n) => n.id.toLowerCase()));
        let candidate = ensurePdfExtension(`${stem} Copy${ext || fallbackExt}`);
        let counter = 2;
        while (existingIds.has(joinPath(original.parentId, candidate).toLowerCase())) {
          candidate = ensurePdfExtension(`${stem} Copy (${counter})${ext || fallbackExt}`);
          counter += 1;
        }
        name = candidate;
        id = joinPath(original.parentId, candidate);
      } else {
        const unique = getUniquePath(
          original.parentId,
          `${stem} Copy${ext || fallbackExt}`,
          originalIsFlow ? 'flowchart' : 'file'
        );
        name = unique.name;
        id = unique.id;
      }

      if (originalIsPdf) {
        const bytes = await resolvePdfBytes(original.id, {
          binaryUrl: original.binaryUrl,
          isElectron: storageSource === 'electron',
        });
        if (bytes) {
          await setPdfBytes(id, bytes);
        } else {
          await copyPdfBytes(original.id, id);
        }

        if (storageSource === 'electron' && window.micaDesktop?.writeBinaryFile && bytes) {
          try {
            await window.micaDesktop.writeBinaryFile(id, uint8ToBase64(bytes));
          } catch (err) {
            showNotice(
              'Could not duplicate PDF on disk',
              'error',
              err instanceof Error ? err.message : undefined
            );
            return;
          }
        } else if (storageSource === 'disk' && diskRootHandle && bytes) {
          try {
            await writeFileToDisk(diskRootHandle, id, bytes);
          } catch (err) {
            showNotice(
              'Could not duplicate PDF on disk',
              'error',
              err instanceof Error ? err.message : undefined
            );
            return;
          }
        }
      } else if (storageSource === 'electron' && window.micaDesktop) {
        try {
          await window.micaDesktop.writeFile(id, original.content ?? '');
        } catch (err) {
          showNotice(
            'Could not duplicate on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        try {
          await writeFileToDisk(diskRootHandle, id, original.content ?? '');
        } catch (err) {
          showNotice(
            'Could not duplicate on disk',
            'error',
            err instanceof Error ? err.message : undefined
          );
          return;
        }
      }

      setNodes((prev) => [
        ...prev,
        {
          id,
          name,
          type: 'file',
          parentId: original.parentId,
          content: originalIsPdf ? '' : original.content ?? '',
          binaryUrl: originalIsPdf ? original.binaryUrl : undefined,
          updatedAt: Date.now(),
        },
      ]);
      openFile(id);
    },
    [nodes, nodesMap, getUniquePath, storageSource, diskRootHandle, openFile, showNotice]
  );

  // Import local files or full directory tree (works everywhere, including inside iframes!)
  const handleImportedList = useCallback(
    async (fileList: FileList, label: string) => {
      const parsed = await parseImportedFileList(fileList, null);
      if (parsed.length === 0) {
        showNotice('No Markdown (.md / .txt), Flowchart (.flow), or PDF (.pdf) files found in selection.', 'warning');
        return;
      }

      if (storageSource === 'electron' && window.micaDesktop) {
        for (const item of parsed) {
          try {
            if (item.type === 'folder') {
              await window.micaDesktop.createFolder(item.id);
            } else if (isPdfFile(item.name)) {
              const bytes = await getCachedPdfBytes(item.id);
              if (bytes && window.micaDesktop.writeBinaryFile) {
                await window.micaDesktop.writeBinaryFile(item.id, uint8ToBase64(bytes));
              }
            } else {
              await window.micaDesktop.writeFile(item.id, item.content ?? '');
            }
          } catch {
            // continue importing remaining items
          }
        }
      } else if (storageSource === 'disk' && diskRootHandle) {
        for (const item of parsed) {
          try {
            if (item.type === 'folder') {
              await createFolderOnDisk(diskRootHandle, item.id);
            } else if (isPdfFile(item.name)) {
              const bytes = await getCachedPdfBytes(item.id);
              if (bytes) {
                await writeFileToDisk(diskRootHandle, item.id, bytes);
              }
            } else {
              await writeFileToDisk(diskRootHandle, item.id, item.content ?? '');
            }
          } catch {
            // continue importing remaining items
          }
        }
      }

      setNodes((prev) => {
        const map = new Map(prev.map((n) => [n.id, n]));
        parsed.forEach((n) => map.set(n.id, n));
        return Array.from(map.values());
      });

      const importedFolders = parsed.filter((n) => n.type === 'folder').map((n) => n.id);
      if (importedFolders.length > 0) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          importedFolders.forEach((f) => next.add(f));
          return next;
        });
      }

      const firstFile = parsed.find((n) => n.type === 'file');
      if (firstFile) {
        openFile(firstFile.id);
      }

      const fileCount = parsed.filter((n) => n.type === 'file').length;
      showNotice(
        `Imported ${fileCount} ${fileCount === 1 ? 'note' : 'notes'} from ${label}`,
        'success'
      );
    },
    [storageSource, diskRootHandle, openFile, showNotice]
  );

  // Mount a browser FileSystemDirectoryHandle, persist it in IndexedDB, and optionally restore last open tabs
  const mountLocalDirectoryHandle = useCallback(
    async (
      dirHandle: FSADirectoryHandle,
      options: { silent?: boolean; restoreSession?: boolean } = {}
    ) => {
      const { silent = false, restoreSession = true } = options;
      const diskNodes = await readLocalDirectoryRecursive(dirHandle);

      setDiskRootHandle(dirHandle);
      setLocalFolderName(dirHandle.name);
      setStorageSource('disk');
      setPendingRestoreHandle(null);
      setNodes(diskNodes);
      setDirtyFileIds(new Set());
      historyRef.current.clear();

      // Persist handle so next launch can automatically reopen this folder
      saveLastDirectoryHandle(dirHandle).catch(() => {});

      const topFolders = diskNodes
        .filter((n) => n.type === 'folder' && n.parentId === null)
        .map((n) => n.id);
      setExpandedFolders(new Set(topFolders));

      const fileIds = new Set(diskNodes.filter((n) => n.type === 'file').map((n) => n.id));
      const savedSession = restoreSession ? loadDiskSession() : null;
      const matchingSession =
        savedSession && savedSession.folderName === dirHandle.name ? savedSession : null;

      const restoredTabs = matchingSession
        ? matchingSession.openTabIds.filter((id) => fileIds.has(id))
        : [];
      const restoredActive =
        matchingSession?.activeFileId && fileIds.has(matchingSession.activeFileId)
          ? matchingSession.activeFileId
          : restoredTabs[0] ?? diskNodes.find((n) => n.type === 'file')?.id ?? null;

      const restoredLayout: PaneLayout =
        matchingSession?.paneLayout ?? paneLayout;
      const restoredCount = getPaneCount(restoredLayout);
      const rawSessionPanes = matchingSession?.paneFileIds
        ? matchingSession.paneFileIds.map((id) => (id && fileIds.has(id) ? id : null))
        : [restoredActive, null, null, null];
      if (!rawSessionPanes[0] && restoredActive) {
        rawSessionPanes[0] = restoredActive;
      }
      const finalPanes = fillPaneSlots(rawSessionPanes, restoredCount, diskNodes, restoredTabs);

      const finalTabsSet = new Set(restoredTabs);
      finalPanes.slice(0, restoredCount).forEach((id) => {
        if (id) finalTabsSet.add(id);
      });
      if (restoredActive) finalTabsSet.add(restoredActive);

      setPaneLayout(restoredLayout);
      setPaneFileIds(finalPanes);
      setActivePaneIndex(0);
      setOpenTabIds(Array.from(finalTabsSet));

      if (!silent) {
        const fileCount = diskNodes.filter((n) => n.type === 'file').length;
        showNotice(
          `Connected to "${dirHandle.name}"`,
          'success',
          `Loaded ${fileCount} local ${fileCount === 1 ? 'file' : 'files'}. Edits save directly to your machine.`
        );
      }
    },
    [paneLayout, showNotice]
  );

  // Remember open tabs, active note & split layout for the connected local folder
  useEffect(() => {
    if (storageSource !== 'disk' || !localFolderName) return;
    saveDiskSession({
      folderName: localFolderName,
      activeFileId,
      openTabIds,
      paneLayout,
      paneFileIds,
    });
  }, [storageSource, localFolderName, activeFileId, openTabIds, paneLayout, paneFileIds]);

  // Browser/PWA startup: automatically reopen the last connected local folder if permission persists,
  // or show a one-click Reopen bar if the browser requires a user gesture to re-grant access.
  useEffect(() => {
    if (window.micaDesktop?.isDesktop) return;
    let cancelled = false;

    const restoreLastFolder = async () => {
      const savedHandle = await loadLastDirectoryHandle();
      if (!savedHandle || cancelled) return;

      const perm = await queryDirectoryPermission(savedHandle, 'readwrite');
      if (cancelled) return;

      if (perm === 'granted') {
        try {
          await mountLocalDirectoryHandle(savedHandle, { silent: true, restoreSession: true });
        } catch (err) {
          if (cancelled) return;
          if (err instanceof DOMException && err.name === 'NotFoundError') {
            clearLastDirectoryHandle().catch(() => {});
            showNotice(
              `Previous folder "${savedHandle.name}" was moved or deleted`,
              'warning',
              'Use Open Local Folder to choose a folder again.'
            );
          } else {
            setPendingRestoreHandle(savedHandle);
          }
        }
      } else if (perm === 'prompt') {
        setPendingRestoreHandle(savedHandle);
      }
    };

    restoreLastFolder().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [mountLocalDirectoryHandle, showNotice]);

  const handleReconnectSavedFolder = useCallback(async () => {
    if (!pendingRestoreHandle || reconnectingSavedFolder) return;
    setReconnectingSavedFolder(true);
    try {
      const perm = await requestDirectoryPermission(pendingRestoreHandle, 'readwrite');
      if (perm === 'granted') {
        await mountLocalDirectoryHandle(pendingRestoreHandle, {
          silent: false,
          restoreSession: true,
        });
      } else {
        showNotice(
          `Permission needed to reopen "${pendingRestoreHandle.name}"`,
          'info',
          'Grant folder access when prompted, or pick a folder with Open Local Folder.'
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        clearLastDirectoryHandle().catch(() => {});
        setPendingRestoreHandle(null);
        showNotice(
          `Folder "${pendingRestoreHandle.name}" could not be found`,
          'warning',
          'It may have been moved or renamed. Use Open Local Folder to select it again.'
        );
      } else {
        showNotice(
          'Could not reopen saved folder',
          'error',
          err instanceof Error ? err.message : undefined
        );
      }
    } finally {
      setReconnectingSavedFolder(false);
    }
  }, [pendingRestoreHandle, reconnectingSavedFolder, mountLocalDirectoryHandle, showNotice]);

  const handleForgetSavedFolder = useCallback(() => {
    setPendingRestoreHandle(null);
    clearLastDirectoryHandle().catch(() => {});
    saveDiskSession(null);
  }, []);

  // Mount real local directory via Electron native dialog OR Browser File System Access API
  const handleOpenLocalFolder = useCallback(async () => {
    if (window.micaDesktop?.isDesktop) {
      try {
        const payload = await window.micaDesktop.pickFolder();
        if (payload) {
          applyDesktopWorkspace(payload, false);
        }
      } catch (err) {
        showNotice(
          'Could not open local folder',
          'error',
          err instanceof Error ? err.message : undefined
        );
      }
      return;
    }

    if (!canPickLocalDirectory()) {
      showNotice(
        'Direct folder sync requires Edge or Chrome on desktop',
        'info',
        'You can still import an entire folder from your PC into Mica Notes and export as a .zip anytime.',
        'Import Folder from PC',
        () => fallbackFolderInputRef.current?.click()
      );
      return;
    }

    try {
      const dirHandle = await window.showDirectoryPicker!({
        id: 'mica-notes-local-folder',
        mode: 'readwrite',
        startIn: 'documents',
      });

      await mountLocalDirectoryHandle(dirHandle, { silent: false, restoreSession: true });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return; // User canceled picker
      }
      // SecurityError happens inside cross-origin preview iframes
      showNotice(
        'Embedded preview blocks direct folder mounting',
        'info',
        'Use Import Local Folder to load a full directory from your PC right here, or open the app in a standalone Edge/Chrome tab for live two-way disk sync.',
        'Import Folder from PC',
        () => fallbackFolderInputRef.current?.click()
      );
    }
  }, [applyDesktopWorkspace, mountLocalDirectoryHandle, showNotice]);

  const isRefreshingDiskRef = useRef(false);
  const lastDiskRefreshAtRef = useRef(0);
  const wasAwayRef = useRef(false);
  const lastUserActivityAtRef = useRef(Date.now());
  const openTabIdsRef = useRef(openTabIds);
  openTabIdsRef.current = openTabIds;
  const activeFileIdRef = useRef(activeFileId);
  activeFileIdRef.current = activeFileId;

  const refreshFromDisk = useCallback(
    async (options: { silent?: boolean } = {}) => {
      const { silent = false } = options;
      if (isRefreshingDiskRef.current) return;

      const { nodes: currentNodes, dirtyFileIds: curDirty, storageSource: curSource } =
        latestStateRef.current;

      // Never overwrite active unsaved edits during a background auto-refresh
      if (silent && (saveTimersRef.current.size > 0 || curDirty.size > 0)) {
        return;
      }

      if (curSource !== 'electron' && curSource !== 'disk') return;
      if (curSource === 'electron' && !window.micaDesktop) return;
      if (curSource === 'disk' && !diskRootHandle) return;

      isRefreshingDiskRef.current = true;
      lastDiskRefreshAtRef.current = Date.now();

      try {
        let refreshedNodes: WorkspaceNode[] = [];
        let folderName = localFolderName || 'Local folder';

        if (curSource === 'electron' && window.micaDesktop) {
          const refreshed = await window.micaDesktop.refreshWorkspace();
          if (!refreshed) return;
          refreshedNodes = refreshed.nodes;
          folderName = refreshed.folderName;
        } else if (curSource === 'disk' && diskRootHandle) {
          const perm = await queryDirectoryPermission(diskRootHandle, 'readwrite');
          if (perm !== 'granted') {
            if (silent) {
              setPendingRestoreHandle(diskRootHandle);
            } else {
              showNotice(
                `Permission needed to refresh "${diskRootHandle.name}"`,
                'warning',
                'Reopen the folder to grant access again.'
              );
            }
            return;
          }
          const existingMap = silent
            ? new Map(currentNodes.map((n) => [n.id, n]))
            : undefined;
          refreshedNodes = await readLocalDirectoryRecursive(diskRootHandle, null, existingMap);
          folderName = diskRootHandle.name;
        }

        // Diff against current workspace state while preserving pinned metadata
        const prevMap = new Map(currentNodes.map((n) => [n.id, n]));
        const nextIds = new Set(refreshedNodes.map((n) => n.id));
        const changedPdfIds: string[] = [];
        const changedTextIds: string[] = [];
        const removedIds: string[] = [];
        let addedCount = 0;
        let updatedCount = 0;

        const mergedNodes = refreshedNodes.map((node) => {
          const prev = prevMap.get(node.id);
          if (!prev) {
            if (node.type === 'file') addedCount += 1;
            return node;
          }
          const withPinned = prev.pinned !== undefined ? { ...node, pinned: prev.pinned } : node;
          if (node.type === 'file') {
            if (isPdfFile(node.name)) {
              if (node.updatedAt !== prev.updatedAt || (!silent && curSource === 'electron')) {
                updatedCount += 1;
                changedPdfIds.push(node.id);
              }
            } else if ((node.content ?? '') !== (prev.content ?? '')) {
              updatedCount += 1;
              changedTextIds.push(node.id);
            }
          }
          return withPinned;
        });

        for (const prev of currentNodes) {
          if (!nextIds.has(prev.id)) {
            removedIds.push(prev.id);
          }
        }
        const removedFileCount = removedIds.filter((id) => prevMap.get(id)?.type === 'file').length;
        const folderTopologyChanged =
          refreshedNodes.length !== currentNodes.length ||
          addedCount > 0 ||
          removedIds.length > 0;
        const hasChanges = folderTopologyChanged || updatedCount > 0;

        if (!hasChanges) {
          if (!silent) {
            setDirtyFileIds(new Set());
            showNotice(`"${folderName}" is up to date`, 'info');
          }
          return;
        }

        // Invalidate cached bytes for externally modified PDFs in Electron mode
        if (curSource === 'electron' && changedPdfIds.length > 0) {
          await Promise.all(changedPdfIds.map((id) => deletePdfBytes(id)));
        }

        // Clear undo history for externally updated or removed files
        changedTextIds.forEach((id) => historyRef.current.delete(id));
        removedIds.forEach((id) => historyRef.current.delete(id));

        setNodes(mergedNodes);
        setDirtyFileIds(new Set());

        if (changedPdfIds.length > 0) {
          setPdfDiskRevisions((prev) => {
            const next = { ...prev };
            for (const id of changedPdfIds) {
              next[id] = (next[id] ?? 0) + 1;
            }
            return next;
          });
        }

        // Prune open tabs and split panes if any files were deleted externally
        if (removedIds.length > 0) {
          const validFileIds = new Set(
            mergedNodes.filter((n) => n.type === 'file').map((n) => n.id)
          );
          const nextTabs = openTabIdsRef.current.filter((id) => validFileIds.has(id));
          const fallback =
            nextTabs[0] ?? mergedNodes.find((n) => n.type === 'file')?.id ?? null;

          setPaneFileIds((panes) =>
            panes.map((paneId, i) => {
              if (!paneId || validFileIds.has(paneId)) return paneId;
              return i === activePaneIndexRef.current ? fallback : null;
            })
          );

          const curActive = activeFileIdRef.current;
          if (curActive && !validFileIds.has(curActive) && fallback && !nextTabs.includes(fallback)) {
            setOpenTabIds([fallback]);
          } else if (nextTabs.length !== openTabIdsRef.current.length) {
            setOpenTabIds(nextTabs);
          }
        }

        const parts: string[] = [];
        if (updatedCount > 0) parts.push(`${updatedCount} updated`);
        if (addedCount > 0) parts.push(`${addedCount} added`);
        if (removedFileCount > 0) parts.push(`${removedFileCount} removed`);
        const detail = parts.length > 0 ? parts.join(' · ') : undefined;

        showNotice(
          silent ? `Synced "${folderName}" from local folder` : `Refreshed "${folderName}" from disk`,
          'success',
          detail
        );
      } catch (err) {
        if (!silent) {
          showNotice(
            'Could not refresh local folder',
            'error',
            err instanceof Error ? err.message : undefined
          );
        }
      } finally {
        isRefreshingDiskRef.current = false;
      }
    },
    [diskRootHandle, localFolderName, showNotice]
  );

  const handleRefreshDisk = useCallback(() => {
    void refreshFromDisk({ silent: false });
  }, [refreshFromDisk]);

  // Automatically refresh from local folder when returning after being away or after idle time
  useEffect(() => {
    const RETURN_COOLDOWN_MS = 3_000;
    const IDLE_AWAY_MS = 60_000;

    let lastActivityWrite = 0;
    const recordActivity = () => {
      const now = Date.now();
      if (now - lastActivityWrite > 5_000) {
        lastActivityWrite = now;
        lastUserActivityAtRef.current = now;
      }
    };

    const handleReturn = async () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      const wasAway = wasAwayRef.current;
      const wasIdle = now - lastUserActivityAtRef.current >= IDLE_AWAY_MS;
      wasAwayRef.current = false;
      lastUserActivityAtRef.current = now;
      lastActivityWrite = now;

      // If browser previously needed permission to reopen the saved folder, check if it is now granted
      if (
        !window.micaDesktop?.isDesktop &&
        latestStateRef.current.storageSource === 'browser' &&
        pendingRestoreHandle
      ) {
        const perm = await queryDirectoryPermission(pendingRestoreHandle, 'readwrite');
        if (perm === 'granted') {
          try {
            await mountLocalDirectoryHandle(pendingRestoreHandle, {
              silent: true,
              restoreSession: true,
            });
          } catch {
            // Keep Reopen bar visible if mounting fails
          }
        }
        return;
      }

      if (
        (wasAway || wasIdle) &&
        now - lastDiskRefreshAtRef.current >= RETURN_COOLDOWN_MS
      ) {
        void refreshFromDisk({ silent: true });
      }
    };

    const handleHidden = () => {
      wasAwayRef.current = true;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleHidden();
      } else {
        void handleReturn();
      }
    };

    const handlePageShow = () => {
      void handleReturn();
    };

    // If the app stays visible on screen while the user is away/idle, silently check for updates
    const idleIntervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (
        now - lastUserActivityAtRef.current >= IDLE_AWAY_MS &&
        now - lastDiskRefreshAtRef.current >= IDLE_AWAY_MS
      ) {
        void refreshFromDisk({ silent: true });
      }
    }, IDLE_AWAY_MS);

    window.addEventListener('pointerdown', recordActivity, { passive: true });
    window.addEventListener('keydown', recordActivity, { passive: true });
    window.addEventListener('wheel', recordActivity, { passive: true });
    window.addEventListener('touchstart', recordActivity, { passive: true });
    window.addEventListener('blur', handleHidden);
    window.addEventListener('focus', handleReturn);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(idleIntervalId);
      window.removeEventListener('pointerdown', recordActivity);
      window.removeEventListener('keydown', recordActivity);
      window.removeEventListener('wheel', recordActivity);
      window.removeEventListener('touchstart', recordActivity);
      window.removeEventListener('blur', handleHidden);
      window.removeEventListener('focus', handleReturn);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshFromDisk, pendingRestoreHandle, mountLocalDirectoryHandle]);

  const handleDisconnectDisk = useCallback(() => {
    setPdfDiskRevisions({});
    if (storageSource === 'electron' && window.micaDesktop) {
      window.micaDesktop.disconnectFolder().catch(() => {});
    }
    clearLastDirectoryHandle().catch(() => {});
    saveDiskSession(null);
    setPendingRestoreHandle(null);

    const savedBrowserNodes = loadInitialNodes();
    setDiskRootHandle(null);
    setLocalFolderName(null);
    setStorageSource('browser');
    setNodes(savedBrowserNodes);
    setDirtyFileIds(new Set());
    const first = savedBrowserNodes.find((n) => n.type === 'file');
    const resetPanes = fillPaneSlots(
      [first ? first.id : null, null, null, null],
      getPaneCount(paneLayout),
      savedBrowserNodes,
      first ? [first.id] : []
    );
    const resetTabs = Array.from(
      new Set(resetPanes.slice(0, getPaneCount(paneLayout)).filter((id): id is string => Boolean(id)))
    );
    setOpenTabIds(resetTabs);
    setPaneFileIds(resetPanes);
    setActivePaneIndex(0);
    showNotice('Returned to Local Scratchpad', 'info');
  }, [storageSource, paneLayout, showNotice]);

  const handleExportZip = useCallback(async () => {
    await exportWorkspaceZip(nodes, localFolderName || 'Mica-Notes');
    showNotice('Exported workspace folder archive (.zip)', 'success');
  }, [nodes, localFolderName, showNotice]);

  const handleDownloadFile = useCallback(
    async (fileId: string) => {
      const target = nodesMap.get(fileId);
      if (!target || target.type !== 'file') return;
      if (isPdfFile(target.name)) {
        const bytes = await resolvePdfBytes(target.id, {
          binaryUrl: target.binaryUrl,
          isElectron: storageSource === 'electron',
        });
        if (!bytes) {
          showNotice(`Could not download ${target.name}`, 'error');
          return;
        }
        downloadSingleFile(target.name, bytes);
        return;
      }
      downloadSingleFile(target.name, target.content ?? '');
    },
    [nodesMap, storageSource, showNotice]
  );

  const deleteDescendantCount = useMemo(() => {
    if (!deleteTargetNode || deleteTargetNode.type !== 'folder') return 0;
    const prefix = `${deleteTargetNode.id}/`;
    return nodes.filter((n) => n.id.startsWith(prefix)).length;
  }, [deleteTargetNode, nodes]);

  return (
    <div className="mica-shell flex flex-col h-screen w-screen overflow-hidden text-[#1A1A1A] dark:text-[#F3F3F3]">
      {/* Hidden fallback folder importer for iframe / restricted environments */}
      <input
        ref={fallbackFolderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleImportedList(e.target.files, 'local folder');
            e.target.value = '';
          }
        }}
      />

      {/* Windows 11 Tabbed Title Bar */}
      <TitleTabBar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        openTabIds={openTabIds}
        activeFileId={activeFileId}
        nodesMap={nodesMap}
        dirtyFileIds={dirtyFileIds}
        onSelectTab={openFile}
        onCloseTab={closeTab}
        onNewNote={handleQuickNewNote}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        storageSource={storageSource}
        localFolderName={localFolderName}
        onOpenLocalFolder={handleOpenLocalFolder}
      />

      {/* Offline Connectivity Bar (Browser/PWA Mode) */}
      <OfflineIndicator />

      {/* One-Click Reopen Last Local Folder Bar (when browser needs a user click to grant permission) */}
      {pendingRestoreHandle && storageSource === 'browser' && (
        <div
          role="region"
          aria-label="Reopen last local folder"
          className="flex items-center justify-between gap-4 px-4 py-2 text-[12.5px] border-b shrink-0 bg-[#EEF5FC] dark:bg-[#1E2E3E] border-[#0067C0]/20 text-[#103E6E] dark:text-[#C4E7FF]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderOpen className="w-4 h-4 shrink-0 text-[#0067C0] dark:text-[#60CDFF]" />
            <div className="truncate">
              <span className="font-semibold">
                Reopen last folder &ldquo;{pendingRestoreHandle.name}&rdquo;
              </span>
              <span className="ml-2 opacity-90 hidden sm:inline">
                Choose &ldquo;Allow on every visit&rdquo; when prompted so it reopens automatically next time.
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={reconnectingSavedFolder}
              onClick={handleReconnectSavedFolder}
              className="h-7 px-3 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {reconnectingSavedFolder ? 'Opening...' : 'Reopen Folder'}
            </button>
            <button
              type="button"
              onClick={handleForgetSavedFolder}
              className="h-7 px-2.5 rounded-md text-[12px] font-medium text-[#103E6E] dark:text-[#C4E7FF] hover:bg-black/10 dark:hover:bg-white/10 whitespace-nowrap cursor-pointer"
            >
              Forget
            </button>
            <button
              type="button"
              onClick={() => setPendingRestoreHandle(null)}
              aria-label="Dismiss reconnect bar"
              className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Non-blocking Windows 11 InfoBar Notification */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-4 px-4 py-2 text-[12.5px] border-b shrink-0 ${
            notice.tone === 'error'
              ? 'bg-[#FDE7E9] dark:bg-[#442726] border-[#C42B1C]/20 text-[#7A1B12] dark:text-[#FFD6D9]'
              : notice.tone === 'warning'
              ? 'bg-[#FFF4CE] dark:bg-[#433519] border-[#9D5D00]/20 text-[#5C3600] dark:text-[#FCE100]'
              : notice.tone === 'success'
              ? 'bg-[#DFF6DD] dark:bg-[#1E3A24] border-[#107C10]/20 text-[#0B4F0B] dark:text-[#B8F0B8]'
              : 'bg-[#EEF5FC] dark:bg-[#1E2E3E] border-[#0067C0]/20 text-[#103E6E] dark:text-[#C4E7FF]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {notice.tone === 'error' || notice.tone === 'warning' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : notice.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <Info className="w-4 h-4 shrink-0" />
            )}
            <div className="truncate">
              <span className="font-semibold">{notice.title}</span>
              {notice.detail && <span className="ml-2 opacity-90">{notice.detail}</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {notice.actionLabel && notice.onAction && (
              <button
                type="button"
                onClick={() => {
                  const fn = notice.onAction;
                  setNotice(null);
                  fn?.();
                }}
                className="h-7 px-3 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] whitespace-nowrap cursor-pointer"
              >
                {notice.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace: File Explorer + Editor/Preview */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {sidebarOpen && (
          <>
            <FileExplorerSidebar
              width={sidebarWidth}
              nodes={nodes}
              tree={tree}
              activeFileId={activeFileId}
              visiblePaneFileIds={paneLayout === 'single' ? undefined : visiblePaneFileIds}
              expandedFolders={expandedFolders}
              onToggleFolder={(folderId) => {
                setExpandedFolders((prev) => {
                  const next = new Set(prev);
                  if (next.has(folderId)) next.delete(folderId);
                  else next.add(folderId);
                  return next;
                });
              }}
              onExpandAll={() => {
                setExpandedFolders(
                  new Set(nodes.filter((n) => n.type === 'folder').map((n) => n.id))
                );
              }}
              onCollapseAll={() => setExpandedFolders(new Set())}
              sortMode={sortMode}
              onChangeSortMode={setSortMode}
              onSelectFile={openFile}
              onOpenInSplitPane={handleOpenInSplitPane}
              onFileDragStart={setDraggingSidebarFile}
              onFileDragEnd={() => setDraggingSidebarFile(null)}
              onCreateNode={handleCreateNode}
              onRenameNode={handleRenameNode}
              onMoveNode={handleMoveNode}
              onOpenMoveDialog={setMoveTargetNode}
              onRequestDelete={setDeleteTargetNode}
              onTogglePin={handleTogglePin}
              onDuplicateFile={handleDuplicateFile}
              onDownloadFile={handleDownloadFile}
              onImportFiles={(files) => handleImportedList(files, 'files')}
              onImportFolder={(files) => handleImportedList(files, 'local folder')}
              onExportZip={handleExportZip}
              storageSource={storageSource}
              localFolderName={localFolderName}
              onRefreshDisk={handleRefreshDisk}
              onDisconnectDisk={handleDisconnectDisk}
              activeLabelFilter={activeLabelFilter}
              onChangeLabelFilter={setActiveLabelFilter}
              onRenameLabel={handleRenameLabel}
              onDeleteLabel={handleDeleteLabel}
              onManageNodeLabels={handleManageNodeLabels}
              mindmapOpen={mindmapOpen}
              onToggleMindmap={handleToggleMindmap}
            />

            {/* Sidebar Resize Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize File Explorer sidebar"
              onMouseDown={() => setDraggingSidebar(true)}
              onDoubleClick={() => setSidebarWidth(272)}
              className={`w-1 -ml-[2px] z-10 cursor-col-resize shrink-0 transition-colors ${
                draggingSidebar
                  ? 'bg-[#0067C0]/40 dark:bg-[#60CDFF]/40'
                  : 'hover:bg-[#0067C0]/25 dark:hover:bg-[#60CDFF]/25'
              }`}
            />
          </>
        )}

        {/* Active Document, Flowchart, or Mindmap Column */}
        <main className="flex flex-col flex-1 min-w-0 min-h-0">
          {mindmapOpen ? (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center bg-white dark:bg-[#272727] text-[13px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                  Loading mindmap graph...
                </div>
              }
            >
              <MindmapView
                workspaceKey={
                  storageSource === 'browser'
                    ? 'browser'
                    : `${storageSource}:${localFolderName || 'default'}`
                }
                workspaceNodes={nodes}
                activeFileId={activeFileId}
                selectedLabels={mindmapSelectedLabels}
                onChangeSelectedLabels={setMindmapSelectedLabels}
                onOpenNote={openFile}
                onCreateAndOpenTarget={(target) => handleOpenWikiLink(target)}
                onCloseMindmap={() => setMindmapOpen(false)}
              />
            </Suspense>
          ) : (
            <>
              <FormatToolbar
                activeFile={activeFile}
                rootLabel={localFolderName || 'Local Workspace'}
                isDirty={activeFile ? dirtyFileIds.has(activeFile.id) : false}
                canUndo={canUndo}
                canRedo={canRedo}
                viewMode={viewMode}
                paneLayout={paneLayout}
                syncScroll={syncScroll}
                outlineOpen={outlineOpen}
                backlinksOpen={backlinksOpen}
                backlinksCount={activeFileBacklinksCount}
                mindmapOpen={mindmapOpen}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onFormat={handleFormatAction}
                onChangeViewMode={setViewMode}
                onChangePaneLayout={handleChangePaneLayout}
                onToggleSyncScroll={() => setSyncScroll((prev) => !prev)}
                onToggleOutline={() => setOutlineOpen((prev) => !prev)}
                onToggleBacklinks={() => setBacklinksOpen((prev) => !prev)}
                onToggleMindmap={handleToggleMindmap}
                onSaveNow={handleSaveNow}
                onDownloadActive={() => activeFile && handleDownloadFile(activeFile.id)}
                onRenameActive={(newName) => activeFile && handleRenameNode(activeFile.id, newName)}
                onOpenMathEditor={handleOpenMathEditor}
                onOpenLinkEditor={handleOpenLinkEditor}
                onOpenNoteLinkDialog={handleOpenNoteLinkDialog}
                datePickerOpen={Boolean(datePopoverState)}
                onOpenDatePicker={handleOpenDatePicker}
              />

              {activeFile && !isActiveFileFlowchart && !isActiveFilePdf && (
                <NoteLabelsBar
                  activeFile={activeFile}
                  labels={activeFileLabels}
                  allWorkspaceLabels={allWorkspaceLabels}
                  activeFilterLabel={activeLabelFilter}
                  templateNotes={templateNotes}
                  onUpdateLabels={handleUpdateActiveLabels}
                  onFilterByLabel={handleToggleLabelFilter}
                  onApplyTemplate={handleApplyTemplate}
                  onMarkActiveAsTemplate={handleMarkActiveAsTemplate}
                  focusRequestTick={labelFocusTick}
                />
              )}

              <MultiPaneWorkspace
                paneLayout={paneLayout}
                paneFileIds={paneFileIds}
                activePaneIndex={activePaneIndex}
                nodesMap={nodesMap}
                workspaceNodes={nodes}
                dirtyFileIds={dirtyFileIds}
                viewMode={viewMode}
                splitRatio={splitRatio}
                onChangeSplitRatio={setSplitRatio}
                syncScroll={syncScroll}
                outlineOpen={outlineOpen}
                backlinksOpen={backlinksOpen}
                paneEditorRefs={paneEditorRefs}
                onFocusPane={handleFocusPane}
                onSelectPaneFile={openFileInPane}
                onCreateNoteInPane={handleCreateNoteInPane}
                onCreateFlowchartInPane={handleCreateFlowchartInPane}
                onMaximizePane={handleMaximizePane}
                onClosePane={handleClosePane}
                onChangeFileContent={(fileId, val) => updateFileContent(fileId, val, true)}
                onCursorChange={(paneIndex, pos) => {
                  if (paneIndex === activePaneIndexRef.current) {
                    setCursorPos(pos);
                  }
                }}
                onFormatShortcut={handleFormatAction}
                onSaveShortcut={handleSaveNow}
                onUndoShortcut={handleUndo}
                onRedoShortcut={handleRedo}
                onCreateFirstNote={handleQuickNewNote}
                onOpenLocalFolder={handleOpenLocalFolder}
                onOpenWikiLink={(paneIndex, target, heading) =>
                  handleOpenWikiLink(target, heading, paneIndex)
                }
                onOpenNoteFromFlowchart={handleOpenNoteFromFlowchart}
                onCreateNoteFromFlowchartShape={handleCreateNoteFromFlowchartShape}
                onJumpToNoteLine={handleJumpToNoteLine}
                onLinkUnlinkedMention={handleLinkUnlinkedMention}
                isElectron={storageSource === 'electron'}
                pdfDiskRevisions={pdfDiskRevisions}
                draggingSidebarFile={draggingSidebarFile}
                onDropFileToSplit={handleDropFileToSplit}
                onClearSidebarDrag={() => setDraggingSidebarFile(null)}
                onPdfBytesChanged={handlePdfBytesChanged}
                onPdfStatsChange={handlePdfStatsChange}
                onNotify={handlePdfNotify}
              />
            </>
          )}
        </main>
      </div>

      {/* Quiet Windows 11 Notepad Document Metrics Footer */}
      <footer className="flex items-center justify-between gap-4 h-7 px-3.5 border-t border-black/[0.07] dark:border-white/[0.07] bg-[#F3F3F5] dark:bg-[#1E1E20] text-[11.5px] text-[#5C5C5C] dark:text-[#9E9E9E] select-none shrink-0 tabular-nums">
        <div className="flex items-center gap-2 min-w-0 truncate">
          {activeFile ? (
            isActiveFileFlowchart && activeFlowchartStats ? (
              <>
                <span>
                  {activeFlowchartStats.shapes}{' '}
                  {activeFlowchartStats.shapes === 1 ? 'shape' : 'shapes'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeFlowchartStats.arrows}{' '}
                  {activeFlowchartStats.arrows === 1 ? 'arrow' : 'arrows'}
                </span>
              </>
            ) : isActiveFilePdf ? (
              activePdfStats ? (
                <>
                  <span>
                    {activePdfStats.pageCount}{' '}
                    {activePdfStats.pageCount === 1 ? 'page' : 'pages'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activePdfStats.annotationCount}{' '}
                    {activePdfStats.annotationCount === 1 ? 'highlight' : 'highlights'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activePdfStats.commentCount}{' '}
                    {activePdfStats.commentCount === 1 ? 'comment' : 'comments'}
                  </span>
                </>
              ) : (
                <span>Loading PDF...</span>
              )
            ) : (
              <>
                <span>
                  Ln {docStats.line}, Col {docStats.col}
                </span>
                <span aria-hidden="true">·</span>
                <span>{docStats.words} words</span>
                <span aria-hidden="true">·</span>
                <span>{docStats.chars} characters</span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden sm:inline">{docStats.readingMinutes} min read</span>
              </>
            )
          ) : (
            <span>Ready</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span>
            {(storageSource === 'disk' || storageSource === 'electron') && localFolderName
              ? `Local Disk (${localFolderName})`
              : 'Browser Storage'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{isActiveFilePdf ? 'Binary' : 'UTF-8'}</span>
          <span aria-hidden="true">·</span>
          <span>
            {isActiveFilePdf
              ? 'PDF'
              : isActiveFileFlowchart
              ? 'Flowchart'
              : 'Markdown'}
          </span>
        </div>
      </footer>

      {/* Modal Dialogs */}
      <Suspense fallback={null}>
        {moveTargetNode && (
          <MoveNodeDialog
            node={moveTargetNode}
            allNodes={nodes}
            rootLabel={localFolderName || 'Local Workspace'}
            onConfirm={(targetFolderId) => {
              const id = moveTargetNode.id;
              setMoveTargetNode(null);
              handleMoveNode(id, targetFolderId);
            }}
            onCancel={() => setMoveTargetNode(null)}
          />
        )}

        {deleteTargetNode && (
          <DeleteConfirmDialog
            node={deleteTargetNode}
            descendantCount={deleteDescendantCount}
            isDiskBacked={storageSource === 'disk' || storageSource === 'electron'}
            onConfirm={handleConfirmDelete}
            onCancel={() => setDeleteTargetNode(null)}
          />
        )}

        {mathModalState?.open && (
          <MathEditorDialog
            initialLatex={mathModalState.initialLatex}
            initialDisplayMode={mathModalState.initialDisplayMode}
            onInsert={handleInsertMath}
            onCancel={() => setMathModalState(null)}
          />
        )}

        {linkModalState?.open && (
          <LinkEditorDialog
            initialTitle={linkModalState.initialTitle}
            initialUrl={linkModalState.initialUrl}
            isEditingExisting={linkModalState.isEditingExisting}
            onInsert={handleInsertLink}
            onCancel={() => setLinkModalState(null)}
          />
        )}

        {noteLinkModalState?.open && (
          <NoteLinkDialog
            workspaceNodes={nodes}
            activeFileId={activeFile?.id ?? null}
            initialTarget={noteLinkModalState.initialTarget}
            initialAlias={noteLinkModalState.initialAlias}
            onInsert={handleInsertNoteLink}
            onCancel={() => setNoteLinkModalState(null)}
          />
        )}
      </Suspense>

      {datePopoverState && (
        <DatePickerPopover
          mode={datePopoverState.mode}
          initialIsoDate={datePopoverState.initialIsoDate}
          initialFormat={datePopoverState.initialFormat}
          anchorRect={datePopoverState.anchorRect}
          onSelectDate={handleInsertDate}
          onClose={() => setDatePopoverState(null)}
        />
      )}
    </div>
  );
}
