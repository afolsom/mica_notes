import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Columns2,
  FilePlus2,
  FileText,
  LayoutGrid,
  Maximize2,
  Rows2,
  Search,
  Workflow,
  X,
} from 'lucide-react';
import {
  EditorHandle,
  HeadingItem,
  PaneLayout,
  ViewMode,
  WorkspaceNode,
} from '../types/notes';
import { PdfDocumentStats } from '../types/pdf';
import { UnlinkedMentionEntry } from '../utils/backlinksUtils';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';
import { FormatAction } from '../utils/markdownUtils';
import type { DraggingSidebarFile } from './FileExplorerSidebar';
import { MarkdownWorkspace, WorkspaceInspectorRail } from './MarkdownWorkspace';

interface SnapRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface SnapTarget {
  layout: PaneLayout;
  paneIndex: number;
  label: string;
  rect: SnapRect;
  kind: 'left' | 'right' | 'top' | 'bottom' | 'center' | 'pane' | 'grid';
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function hasDataTransferType(e: React.DragEvent, type: string): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i++) {
    if (types[i].toLowerCase() === type.toLowerCase()) return true;
  }
  return false;
}

function isSidebarFileDrag(
  e: React.DragEvent,
  draggingSidebarFile: DraggingSidebarFile | null | undefined
): boolean {
  return Boolean(draggingSidebarFile) || hasDataTransferType(e, 'application/x-mica-note-id');
}

function isSidebarMarkdownDrag(
  e: React.DragEvent,
  draggingSidebarFile: DraggingSidebarFile | null | undefined
): boolean {
  if (draggingSidebarFile) return draggingSidebarFile.isMarkdown;
  return hasDataTransferType(e, 'application/x-mica-markdown-note-id');
}

function computeMultiPaneSnap(
  nx: number,
  ny: number,
  paneLayout: PaneLayout,
  colSplit: number,
  rowSplit: number
): SnapTarget {
  const px = nx * 100;
  const py = ny * 100;

  if (paneLayout === 'vertical') {
    const isLeft = px < colSplit;
    return {
      layout: 'vertical',
      paneIndex: isLeft ? 0 : 1,
      label: isLeft ? 'Pane 1 · Left' : 'Pane 2 · Right',
      rect: isLeft
        ? { left: 0, top: 0, width: colSplit, height: 100 }
        : { left: colSplit, top: 0, width: 100 - colSplit, height: 100 },
      kind: 'pane',
    };
  }

  if (paneLayout === 'horizontal') {
    const isTop = py < rowSplit;
    return {
      layout: 'horizontal',
      paneIndex: isTop ? 0 : 1,
      label: isTop ? 'Pane 1 · Top' : 'Pane 2 · Bottom',
      rect: isTop
        ? { left: 0, top: 0, width: 100, height: rowSplit }
        : { left: 0, top: rowSplit, width: 100, height: 100 - rowSplit },
      kind: 'pane',
    };
  }

  // 4-pane grid
  const isLeft = px < colSplit;
  const isTop = py < rowSplit;
  const paneIndex = isTop ? (isLeft ? 0 : 1) : isLeft ? 2 : 3;
  const labels = [
    'Pane 1 · Top Left',
    'Pane 2 · Top Right',
    'Pane 3 · Bottom Left',
    'Pane 4 · Bottom Right',
  ];
  return {
    layout: 'grid',
    paneIndex,
    label: labels[paneIndex],
    rect: {
      left: isLeft ? 0 : colSplit,
      top: isTop ? 0 : rowSplit,
      width: isLeft ? colSplit : 100 - colSplit,
      height: isTop ? rowSplit : 100 - rowSplit,
    },
    kind: 'grid',
  };
}

function computeSinglePaneSnap(
  nx: number,
  ny: number,
  isSingleFlowchart: boolean,
  isMarkdown: boolean,
  hasExistingFile: boolean
): SnapTarget | null {
  if (!hasExistingFile) {
    return {
      layout: 'single',
      paneIndex: 0,
      label: 'Open Here',
      rect: { left: 0, top: 0, width: 100, height: 100 },
      kind: 'center',
    };
  }

  // Leave the center of a flowchart canvas open for linking/creating shapes while still allowing crisp edge splits
  const edgeThreshold = isSingleFlowchart && isMarkdown ? 0.12 : 0.24;
  const dLeft = nx;
  const dRight = 1 - nx;
  const dTop = ny;
  const dBottom = 1 - ny;
  const minDist = Math.min(dLeft, dRight, dTop, dBottom);

  if (minDist < edgeThreshold) {
    if (minDist === dLeft) {
      return {
        layout: 'vertical',
        paneIndex: 0,
        label: 'Snap Left · Split Screen',
        rect: { left: 0, top: 0, width: 50, height: 100 },
        kind: 'left',
      };
    }
    if (minDist === dRight) {
      return {
        layout: 'vertical',
        paneIndex: 1,
        label: 'Snap Right · Split Screen',
        rect: { left: 50, top: 0, width: 50, height: 100 },
        kind: 'right',
      };
    }
    if (minDist === dTop) {
      return {
        layout: 'horizontal',
        paneIndex: 0,
        label: 'Snap Top · Split Screen',
        rect: { left: 0, top: 0, width: 100, height: 50 },
        kind: 'top',
      };
    }
    return {
      layout: 'horizontal',
      paneIndex: 1,
      label: 'Snap Bottom · Split Screen',
      rect: { left: 0, top: 50, width: 100, height: 50 },
      kind: 'bottom',
    };
  }

  if (isSingleFlowchart && isMarkdown) {
    return null;
  }

  return {
    layout: 'single',
    paneIndex: 0,
    label: 'Open Here',
    rect: { left: 0, top: 0, width: 100, height: 100 },
    kind: 'center',
  };
}

function isSameSnapTarget(a: SnapTarget | null, b: SnapTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.layout === b.layout &&
    a.paneIndex === b.paneIndex &&
    a.kind === b.kind &&
    a.rect.left === b.rect.left &&
    a.rect.top === b.rect.top &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height
  );
}

const SnapPreviewOverlay: React.FC<{
  target: SnapTarget | null;
  draggingFile: DraggingSidebarFile | null | undefined;
  showEdgeHints?: boolean;
}> = ({ target, draggingFile, showEdgeHints = false }) => {
  return (
    <div className="absolute inset-0 pointer-events-none z-35 overflow-hidden">
      {/* Subtle magnetic edge guides in single-pane mode so drag-to-split is immediately discoverable */}
      {showEdgeHints && !target && (
        <>
          <div className="absolute left-2 top-6 bottom-6 w-2 rounded-full bg-[#0067C0]/20 dark:bg-[#60CDFF]/25" />
          <div className="absolute right-2 top-6 bottom-6 w-2 rounded-full bg-[#0067C0]/20 dark:bg-[#60CDFF]/25" />
          <div className="absolute top-2 left-8 right-8 h-2 rounded-full bg-[#0067C0]/20 dark:bg-[#60CDFF]/25" />
          <div className="absolute bottom-2 left-8 right-8 h-2 rounded-full bg-[#0067C0]/20 dark:bg-[#60CDFF]/25" />
        </>
      )}

      {/* Smoothly gliding magnetic snap rectangle */}
      {target && (
        <div
          style={{
            left: `${target.rect.left}%`,
            top: `${target.rect.top}%`,
            width: `${target.rect.width}%`,
            height: `${target.rect.height}%`,
          }}
          className="absolute p-1.5 transition-[left,top,width,height] duration-150 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
        >
          <div className="w-full h-full rounded-lg border-2 border-[#0067C0] dark:border-[#60CDFF] bg-[#0067C0]/[0.11] dark:bg-[#60CDFF]/[0.13] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.45)] dark:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.3)] flex items-center justify-center">
            <div className="flex items-center gap-2 max-w-[85%] px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#23262B]/95 border border-[#0067C0]/30 dark:border-[#60CDFF]/35 shadow-lg backdrop-blur-sm">
              {target.kind === 'left' || target.kind === 'right' ? (
                <Columns2 className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              ) : target.kind === 'top' || target.kind === 'bottom' ? (
                <Rows2 className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              ) : target.kind === 'grid' ? (
                <LayoutGrid className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              ) : draggingFile && isFlowchartFile(draggingFile.name) ? (
                <Workflow className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              ) : draggingFile && isPdfFile(draggingFile.name) ? (
                <BookOpen className="w-4 h-4 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              )}
              <div className="min-w-0 leading-tight">
                <div className="text-[12px] font-semibold text-[#0067C0] dark:text-[#60CDFF] whitespace-nowrap">
                  {target.label}
                </div>
                {draggingFile?.name && (
                  <div className="text-[11px] text-[#3A3A3A] dark:text-[#D4D4D4] truncate">
                    {draggingFile.name}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const FlowchartView = lazy(() =>
  import('./FlowchartView').then((m) => ({ default: m.FlowchartView }))
);

const PdfViewer = lazy(() =>
  import('./PdfViewer').then((m) => ({ default: m.PdfViewer }))
);

interface MultiPaneWorkspaceProps {
  paneLayout: PaneLayout;
  paneFileIds: Array<string | null>;
  activePaneIndex: number;
  nodesMap: Map<string, WorkspaceNode>;
  workspaceNodes: WorkspaceNode[];
  dirtyFileIds: Set<string>;
  viewMode: ViewMode;
  splitRatio: number;
  onChangeSplitRatio: (ratio: number) => void;
  syncScroll: boolean;
  outlineOpen: boolean;
  backlinksOpen: boolean;
  paneEditorRefs: React.RefObject<EditorHandle | null>[];
  onFocusPane: (paneIndex: number) => void;
  onSelectPaneFile: (paneIndex: number, fileId: string | null) => void;
  onCreateNoteInPane: (paneIndex: number) => void;
  onCreateFlowchartInPane: (paneIndex: number) => void;
  onMaximizePane: (paneIndex: number) => void;
  onClosePane: (paneIndex: number) => void;
  onChangeFileContent: (fileId: string, nextContent: string) => void;
  onCursorChange: (paneIndex: number, pos: number) => void;
  onFormatShortcut: (action: FormatAction) => void;
  onSaveShortcut: () => void;
  onUndoShortcut: () => void;
  onRedoShortcut: () => void;
  onCreateFirstNote: () => void;
  onOpenLocalFolder: () => void;
  onOpenWikiLink: (paneIndex: number, target: string, heading?: string) => void;
  onOpenNoteFromFlowchart: (fileId: string, sourcePaneIndex: number) => void;
  onCreateNoteFromFlowchartShape: (
    title: string,
    notes: string | undefined,
    parentFolderId: string | null
  ) => Promise<WorkspaceNode | null>;
  onJumpToNoteLine: (fileId: string, line: number) => void;
  onLinkUnlinkedMention: (mention: UnlinkedMentionEntry) => void;
  isElectron?: boolean;
  pdfDiskRevisions?: Record<string, number>;
  draggingSidebarFile?: DraggingSidebarFile | null;
  onDropFileToSplit?: (fileId: string, layout: PaneLayout, targetPaneIndex: number) => void;
  onClearSidebarDrag?: () => void;
  onPdfBytesChanged?: (fileId: string, bytes: Uint8Array, stats: PdfDocumentStats) => void;
  onPdfStatsChange?: (fileId: string, stats: PdfDocumentStats) => void;
  onNotify?: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface PaneHeaderProps {
  paneIndex: number;
  file: WorkspaceNode | null;
  isActive: boolean;
  isDirty: boolean;
  canCloseSplit: boolean;
  allFiles: WorkspaceNode[];
  visibleFileIds: Set<string>;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  onClosePicker: () => void;
  onSelectFile: (fileId: string) => void;
  onCreateNote: () => void;
  onCreateFlowchart: () => void;
  onMaximize: () => void;
  onCloseOrClear: () => void;
}

const PaneHeader: React.FC<PaneHeaderProps> = ({
  paneIndex,
  file,
  isActive,
  isDirty,
  canCloseSplit,
  allFiles,
  visibleFileIds,
  pickerOpen,
  onTogglePicker,
  onClosePicker,
  onSelectFile,
  onCreateNote,
  onCreateFlowchart,
  onMaximize,
  onCloseOrClear,
}) => {
  const [search, setSearch] = useState('');
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!pickerOpen) {
      setSearch('');
      return;
    }
    window.requestAnimationFrame(() => searchInputRef.current?.focus());

    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        onClosePicker();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClosePicker();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [pickerOpen, onClosePicker]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allFiles;
    return allFiles.filter(
      (f) => f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q)
    );
  }, [allFiles, search]);

  return (
    <div
      className={`flex items-center justify-between gap-2 h-9 px-2.5 border-t-2 border-b shrink-0 select-none transition-colors ${
        isActive
          ? 'border-t-[#0067C0] dark:border-t-[#60CDFF] border-b-black/[0.07] dark:border-b-white/[0.08] bg-[#F7F9FC] dark:bg-[#232830]'
          : 'border-t-transparent border-b-black/[0.06] dark:border-b-white/[0.06] bg-[#F5F5F7] dark:bg-[#202022]'
      }`}
    >
      {/* Left: Pane index + searchable note switcher */}
      <div ref={menuContainerRef} className="relative flex items-center gap-1.5 min-w-0 flex-1">
        <span
          className={`text-[11px] font-mono tabular-nums w-4 text-center shrink-0 ${
            isActive
              ? 'font-semibold text-[#0067C0] dark:text-[#60CDFF]'
              : 'text-[#848484] dark:text-[#7A7A7A]'
          }`}
          aria-hidden="true"
        >
          {paneIndex + 1}
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePicker();
          }}
          title={file ? `${file.id} — Click to switch file` : 'Choose a note, flowchart, or PDF for this pane'}
          className="flex items-center gap-1.5 min-w-0 max-w-full h-7 px-2 rounded-md text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer"
        >
          {file && isFlowchartFile(file.name) ? (
            <Workflow
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive
                  ? 'text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#5C5C5C] dark:text-[#9E9E9E]'
              }`}
            />
          ) : file && isPdfFile(file.name) ? (
            <BookOpen
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive
                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                  : 'text-[#9A5B40] dark:text-[#B98569]'
              }`}
            />
          ) : (
            <FileText
              className={`w-3.5 h-3.5 shrink-0 ${
                file
                  ? isActive
                    ? 'text-[#0067C0] dark:text-[#60CDFF]'
                    : 'text-[#5C5C5C] dark:text-[#9E9E9E]'
                  : 'text-[#9A9A9A] dark:text-[#6E6E6E]'
              }`}
            />
          )}
          <span
            className={`text-[12.5px] truncate ${
              file
                ? isActive
                  ? 'font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]'
                  : 'font-medium text-[#333333] dark:text-[#D4D4D4]'
                : 'text-[#767676] dark:text-[#8E8E8E]'
            }`}
          >
            {file ? file.name : 'Select a file...'}
          </span>
          {isDirty && (
            <span
              className="text-[#0067C0] dark:text-[#60CDFF] text-[13px] leading-none shrink-0"
              title="Unsaved changes"
            >
              •
            </span>
          )}
          <ChevronDown className="w-3 h-3 text-[#767676] dark:text-[#8E8E8E] shrink-0" />
        </button>

        {file?.parentId && (
          <span className="hidden lg:inline text-[11px] text-[#848484] dark:text-[#8A8A8A] truncate min-w-0">
            {file.parentId}
          </span>
        )}

        {/* Note Switcher Popover */}
        {pickerOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute left-0 top-full mt-1 w-68 max-w-[85vw] rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl z-40 overflow-hidden"
          >
            <div className="p-2 border-b border-black/[0.06] dark:border-white/[0.06]">
              <div className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#F3F3F5] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.08] focus-within:border-[#0067C0] dark:focus-within:border-[#60CDFF]">
                <Search className="w-3.5 h-3.5 text-[#767676] dark:text-[#8E8E8E] shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Switch note, flowchart, or PDF..."
                  className="w-full text-[12px] bg-transparent outline-none text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A]"
                />
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto py-1">
              {filteredFiles.length === 0 ? (
                <div className="px-3 py-4 text-center text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                  No matching files
                </div>
              ) : (
                filteredFiles.map((item) => {
                  const isCurrent = file?.id === item.id;
                  const openElsewhere = !isCurrent && visibleFileIds.has(item.id);
                  const itemIsFlow = isFlowchartFile(item.name);
                  const itemIsPdf = isPdfFile(item.name);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectFile(item.id);
                        onClosePicker();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                          : 'text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {itemIsFlow ? (
                          <Workflow className="w-3.5 h-3.5 shrink-0 text-[#0067C0] dark:text-[#60CDFF]" />
                        ) : itemIsPdf ? (
                          <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#C2410C] dark:text-[#FB923C]" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 shrink-0 text-[#6E6E6E] dark:text-[#969696]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium truncate">{item.name}</div>
                          {item.parentId && (
                            <div className="text-[10.5px] text-[#767676] dark:text-[#8E8E8E] truncate">
                              {item.parentId}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {openElsewhere && (
                          <span className="text-[10.5px] text-[#767676] dark:text-[#8E8E8E]">
                            Open
                          </span>
                        )}
                        {isCurrent && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="p-1.5 border-t border-black/[0.06] dark:border-white/[0.06] bg-[#FAFAFC] dark:bg-[#252527] grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  onClosePicker();
                  onCreateNote();
                }}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[12px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/10 dark:hover:bg-[#60CDFF]/15 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>+ Note</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClosePicker();
                  onCreateFlowchart();
                }}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[12px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/10 dark:hover:bg-[#60CDFF]/15 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Workflow className="w-3.5 h-3.5" />
                <span>+ Flow</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right: Maximize & Close/Clear actions */}
      <div className="flex items-center gap-0.5 shrink-0">
        {file && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMaximize();
            }}
            title="Expand to single view"
            aria-label={`Expand pane ${paneIndex + 1} to single view`}
            className="flex items-center justify-center w-6 h-6 rounded text-[#5C5C5C] dark:text-[#9E9E9E] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}

        {(canCloseSplit || file) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCloseOrClear();
            }}
            title={canCloseSplit ? 'Close split pane' : 'Clear note from pane'}
            aria-label={canCloseSplit ? `Close pane ${paneIndex + 1}` : `Clear pane ${paneIndex + 1}`}
            className="flex items-center justify-center w-6 h-6 rounded text-[#5C5C5C] dark:text-[#9E9E9E] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};

export const MultiPaneWorkspace: React.FC<MultiPaneWorkspaceProps> = ({
  paneLayout,
  paneFileIds,
  activePaneIndex,
  nodesMap,
  workspaceNodes,
  dirtyFileIds,
  viewMode,
  splitRatio,
  onChangeSplitRatio,
  syncScroll,
  outlineOpen,
  backlinksOpen,
  paneEditorRefs,
  onFocusPane,
  onSelectPaneFile,
  onCreateNoteInPane,
  onCreateFlowchartInPane,
  onMaximizePane,
  onClosePane,
  onChangeFileContent,
  onCursorChange,
  onFormatShortcut,
  onSaveShortcut,
  onUndoShortcut,
  onRedoShortcut,
  onCreateFirstNote,
  onOpenLocalFolder,
  onOpenWikiLink,
  onOpenNoteFromFlowchart,
  onCreateNoteFromFlowchartShape,
  onJumpToNoteLine,
  onLinkUnlinkedMention,
  isElectron,
  pdfDiskRevisions,
  draggingSidebarFile,
  onDropFileToSplit,
  onClearSidebarDrag,
  onPdfBytesChanged,
  onPdfStatsChange,
  onNotify,
}) => {
  const singleContainerRef = useRef<HTMLDivElement>(null);
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const [colSplit, setColSplit] = useState(50);
  const [rowSplit, setRowSplit] = useState(50);
  const [draggingAxis, setDraggingAxis] = useState<'col' | 'row' | null>(null);
  const [openPickerPane, setOpenPickerPane] = useState<number | null>(null);
  const [snapTarget, setSnapTarget] = useState<SnapTarget | null>(null);

  const updateSnapTarget = useCallback((next: SnapTarget | null) => {
    setSnapTarget((prev) => (isSameSnapTarget(prev, next) ? prev : next));
  }, []);

  // Reset picker and snap highlight when layout changes
  useEffect(() => {
    setOpenPickerPane(null);
    setSnapTarget(null);
  }, [paneLayout]);

  // Clear snap highlight immediately when sidebar drag ends anywhere
  useEffect(() => {
    if (!draggingSidebarFile) {
      setSnapTarget(null);
    }
  }, [draggingSidebarFile]);

  // Failsafe global dragend/drop cleanup so the snap overlay never gets stuck
  useEffect(() => {
    const clear = () => {
      setSnapTarget(null);
    };
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);

  // Smooth resizable grid dividers (rAF-throttled)
  useEffect(() => {
    if (!draggingAxis) return;
    let rafId: number | null = null;
    let latestX = 0;
    let latestY = 0;

    const applyResize = () => {
      rafId = null;
      const container = gridContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (draggingAxis === 'col' && rect.width > 0) {
        const pct = ((latestX - rect.left) / rect.width) * 100;
        setColSplit(Math.max(22, Math.min(78, pct)));
      } else if (draggingAxis === 'row' && rect.height > 0) {
        const pct = ((latestY - rect.top) / rect.height) * 100;
        setRowSplit(Math.max(22, Math.min(78, pct)));
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      latestX = e.clientX;
      latestY = e.clientY;
      if (rafId === null) {
        rafId = requestAnimationFrame(applyResize);
      }
    };

    const handleMouseUp = () => setDraggingAxis(null);

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [draggingAxis]);

  const allFiles = useMemo(
    () =>
      workspaceNodes
        .filter((n) => n.type === 'file')
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
    [workspaceNodes]
  );

  const paneCount = paneLayout === 'single' ? 1 : paneLayout === 'grid' ? 4 : 2;

  const visibleFileIds = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < paneCount; i++) {
      const id = paneFileIds[i];
      if (id) set.add(id);
    }
    return set;
  }, [paneFileIds, paneCount]);

  const activeFileId = paneFileIds[activePaneIndex] ?? null;
  const activeFile = activeFileId ? nodesMap.get(activeFileId) ?? null : null;
  const activeValidFile = activeFile && activeFile.type === 'file' ? activeFile : null;

  const handleJumpActiveHeading = useCallback(
    (heading: HeadingItem) => {
      paneEditorRefs[activePaneIndex]?.current?.scrollToLine(heading.line);
    },
    [paneEditorRefs, activePaneIndex]
  );

  const resolveDraggedFileId = useCallback(
    (e: React.DragEvent): string | null => {
      const id =
        draggingSidebarFile?.id ||
        e.dataTransfer.getData('application/x-mica-note-id') ||
        e.dataTransfer.getData('text/plain');
      if (!id) return null;
      const node = nodesMap.get(id);
      return node && node.type === 'file' ? node.id : null;
    },
    [draggingSidebarFile, nodesMap]
  );

  const commitSnapDrop = useCallback(
    (fileId: string, target: SnapTarget) => {
      if (onDropFileToSplit) {
        onDropFileToSplit(fileId, target.layout, target.paneIndex);
      } else {
        onSelectPaneFile(target.paneIndex, fileId);
      }
    },
    [onDropFileToSplit, onSelectPaneFile]
  );

  const handleMultiPaneDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      const container = gridContainerRef.current;
      if (!container) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = clamp01((e.clientX - rect.left) / rect.width);
      const ny = clamp01((e.clientY - rect.top) / rect.height);
      const target = computeMultiPaneSnap(nx, ny, paneLayout, colSplit, rowSplit);
      updateSnapTarget(target);
    },
    [draggingSidebarFile, paneLayout, colSplit, rowSplit, updateSnapTarget]
  );

  const handleMultiPaneDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      const fileId = resolveDraggedFileId(e);
      const container = gridContainerRef.current;
      if (!fileId || !container) {
        updateSnapTarget(null);
        onClearSidebarDrag?.();
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const rect = container.getBoundingClientRect();
      const nx = rect.width > 0 ? clamp01((e.clientX - rect.left) / rect.width) : 0;
      const ny = rect.height > 0 ? clamp01((e.clientY - rect.top) / rect.height) : 0;
      const target = computeMultiPaneSnap(nx, ny, paneLayout, colSplit, rowSplit);
      commitSnapDrop(fileId, target);
      updateSnapTarget(null);
      onClearSidebarDrag?.();
    },
    [
      draggingSidebarFile,
      resolveDraggedFileId,
      paneLayout,
      colSplit,
      rowSplit,
      commitSnapDrop,
      updateSnapTarget,
      onClearSidebarDrag,
    ]
  );

  // Single-pane layout delegates directly to FlowchartView, PdfViewer, or MarkdownWorkspace
  // with magnetic edge-snap zones so dragging a file near any edge automatically splits the screen.
  if (paneLayout === 'single') {
    const singleFileId = paneFileIds[0] ?? null;
    const singleNode = singleFileId ? nodesMap.get(singleFileId) ?? null : null;
    const singleFile = singleNode && singleNode.type === 'file' ? singleNode : null;
    const isSingleFlowchart = Boolean(singleFile && isFlowchartFile(singleFile.name));

    const getSingleTarget = (e: React.DragEvent<HTMLDivElement>): SnapTarget | null => {
      const container = singleContainerRef.current;
      if (!container) return null;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const nx = clamp01((e.clientX - rect.left) / rect.width);
      const ny = clamp01((e.clientY - rect.top) / rect.height);
      const isMd = isSidebarMarkdownDrag(e, draggingSidebarFile);
      return computeSinglePaneSnap(nx, ny, isSingleFlowchart, isMd, Boolean(singleFile));
    };

    const handleSingleDragOverCapture = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      if (!isSingleFlowchart || !isSidebarMarkdownDrag(e, draggingSidebarFile)) return;
      const target = getSingleTarget(e);
      if (target) {
        // Edge strip wins so users can split a note side-by-side with a flowchart
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        updateSnapTarget(target);
      } else {
        // Interior stays open for FlowchartView shape linking/creation
        updateSnapTarget(null);
      }
    };

    const handleSingleDropCapture = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      if (!isSingleFlowchart || !isSidebarMarkdownDrag(e, draggingSidebarFile)) return;
      const target = getSingleTarget(e);
      if (!target) {
        updateSnapTarget(null);
        return;
      }
      const fileId = resolveDraggedFileId(e);
      if (!fileId) {
        updateSnapTarget(null);
        onClearSidebarDrag?.();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      commitSnapDrop(fileId, target);
      updateSnapTarget(null);
      onClearSidebarDrag?.();
    };

    const handleSingleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      const target = getSingleTarget(e);
      if (!target) {
        updateSnapTarget(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      updateSnapTarget(target);
    };

    const handleSingleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isSidebarFileDrag(e, draggingSidebarFile)) return;
      const target = getSingleTarget(e);
      if (!target) {
        updateSnapTarget(null);
        return;
      }
      const fileId = resolveDraggedFileId(e);
      if (!fileId) {
        updateSnapTarget(null);
        onClearSidebarDrag?.();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      commitSnapDrop(fileId, target);
      updateSnapTarget(null);
      onClearSidebarDrag?.();
    };

    return (
      <div
        ref={singleContainerRef}
        onDragOverCapture={handleSingleDragOverCapture}
        onDropCapture={handleSingleDropCapture}
        onDragOver={handleSingleDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            updateSnapTarget(null);
          }
        }}
        onDrop={handleSingleDrop}
        className="flex flex-1 min-w-0 min-h-0 relative overflow-hidden"
      >
        {singleFile && isFlowchartFile(singleFile.name) ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center bg-[#FBFBFD] dark:bg-[#202022] text-[13px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                Loading flowchart editor...
              </div>
            }
          >
            <FlowchartView
              file={singleFile}
              workspaceNodes={workspaceNodes}
              onChangeContent={(val) => onChangeFileContent(singleFile.id, val)}
              onOpenNote={(fileId) => onOpenNoteFromFlowchart(fileId, 0)}
              onCreateNoteFromShape={onCreateNoteFromFlowchartShape}
              isActivePane
            />
          </Suspense>
        ) : singleFile && isPdfFile(singleFile.name) ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center bg-[#FBFBFD] dark:bg-[#202022] text-[13px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                Loading PDF reader...
              </div>
            }
          >
            <PdfViewer
              file={singleFile}
              isElectron={isElectron}
              diskRevision={pdfDiskRevisions?.[singleFile.id] ?? 0}
              onPdfBytesChanged={onPdfBytesChanged}
              onStatsChange={onPdfStatsChange}
              onNotify={onNotify}
            />
          </Suspense>
        ) : (
          <MarkdownWorkspace
            activeFile={singleFile}
            workspaceNodes={workspaceNodes}
            viewMode={viewMode}
            splitRatio={splitRatio}
            onChangeSplitRatio={onChangeSplitRatio}
            syncScroll={syncScroll}
            outlineOpen={outlineOpen}
            backlinksOpen={backlinksOpen}
            editorRef={paneEditorRefs[0]}
            onChangeContent={(val) => singleFile && onChangeFileContent(singleFile.id, val)}
            onCursorChange={(pos) => onCursorChange(0, pos)}
            onFormatShortcut={onFormatShortcut}
            onSaveShortcut={onSaveShortcut}
            onUndoShortcut={onUndoShortcut}
            onRedoShortcut={onRedoShortcut}
            onCreateFirstNote={onCreateFirstNote}
            onOpenLocalFolder={onOpenLocalFolder}
            onOpenWikiLink={(target, heading) => onOpenWikiLink(0, target, heading)}
            onJumpToNoteLine={onJumpToNoteLine}
            onLinkUnlinkedMention={onLinkUnlinkedMention}
          />
        )}

        <SnapPreviewOverlay
          target={snapTarget}
          draggingFile={draggingSidebarFile}
          showEdgeHints={Boolean(draggingSidebarFile && singleFile)}
        />
      </div>
    );
  }

  const gridStyle: React.CSSProperties =
    paneLayout === 'vertical'
      ? {
          gridTemplateColumns: `${colSplit}% ${100 - colSplit}%`,
          gridTemplateRows: '100%',
        }
      : paneLayout === 'horizontal'
      ? {
          gridTemplateColumns: '100%',
          gridTemplateRows: `${rowSplit}% ${100 - rowSplit}%`,
        }
      : {
          gridTemplateColumns: `${colSplit}% ${100 - colSplit}%`,
          gridTemplateRows: `${rowSplit}% ${100 - rowSplit}%`,
        };

  const hasColDivider = paneLayout === 'vertical' || paneLayout === 'grid';
  const hasRowDivider = paneLayout === 'horizontal' || paneLayout === 'grid';

  return (
    <div className="flex flex-1 min-w-0 min-h-0 bg-white dark:bg-[#272727] overflow-hidden">
      <div
        ref={gridContainerRef}
        style={gridStyle}
        onDragOver={handleMultiPaneDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            updateSnapTarget(null);
          }
        }}
        onDrop={handleMultiPaneDrop}
        className="grid flex-1 min-w-0 min-h-0 relative bg-black/[0.08] dark:bg-white/[0.09] gap-px overflow-hidden"
      >
        {Array.from({ length: paneCount }, (_, paneIndex) => {
          const paneFileId = paneFileIds[paneIndex] ?? null;
          const node = paneFileId ? nodesMap.get(paneFileId) ?? null : null;
          const paneFile = node && node.type === 'file' ? node : null;
          const isActive = paneIndex === activePaneIndex;

          return (
            <section
              key={paneIndex}
              aria-label={`Note pane ${paneIndex + 1}${paneFile ? `: ${paneFile.name}` : ''}`}
              onMouseDownCapture={() => {
                if (!isActive) onFocusPane(paneIndex);
              }}
              onFocusCapture={() => {
                if (!isActive) onFocusPane(paneIndex);
              }}
              className="flex flex-col min-w-0 min-h-0 overflow-hidden bg-white dark:bg-[#272727] relative"
            >
              <PaneHeader
                paneIndex={paneIndex}
                file={paneFile}
                isActive={isActive}
                isDirty={paneFile ? dirtyFileIds.has(paneFile.id) : false}
                canCloseSplit={paneLayout === 'vertical' || paneLayout === 'horizontal'}
                allFiles={allFiles}
                visibleFileIds={visibleFileIds}
                pickerOpen={openPickerPane === paneIndex}
                onTogglePicker={() =>
                  setOpenPickerPane((prev) => (prev === paneIndex ? null : paneIndex))
                }
                onClosePicker={() =>
                  setOpenPickerPane((prev) => (prev === paneIndex ? null : prev))
                }
                onSelectFile={(fileId) => onSelectPaneFile(paneIndex, fileId)}
                onCreateNote={() => onCreateNoteInPane(paneIndex)}
                onCreateFlowchart={() => onCreateFlowchartInPane(paneIndex)}
                onMaximize={() => onMaximizePane(paneIndex)}
                onCloseOrClear={() => onClosePane(paneIndex)}
              />

              {paneFile ? (
                isFlowchartFile(paneFile.name) ? (
                  <div
                    className="flex-1 flex flex-col min-w-0 min-h-0"
                    onDragOverCapture={(e) => {
                      if (isSidebarMarkdownDrag(e, draggingSidebarFile)) {
                        updateSnapTarget(null);
                      }
                    }}
                  >
                    <Suspense
                      fallback={
                        <div className="flex-1 flex items-center justify-center bg-[#FBFBFD] dark:bg-[#202022] text-[12.5px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                          Loading flowchart...
                        </div>
                      }
                    >
                      <FlowchartView
                        file={paneFile}
                        workspaceNodes={workspaceNodes}
                        onChangeContent={(val) => onChangeFileContent(paneFile.id, val)}
                        onOpenNote={(fileId) => onOpenNoteFromFlowchart(fileId, paneIndex)}
                        onCreateNoteFromShape={onCreateNoteFromFlowchartShape}
                        compact
                        isActivePane={isActive}
                      />
                    </Suspense>
                  </div>
                ) : isPdfFile(paneFile.name) ? (
                  <Suspense
                    fallback={
                      <div className="flex-1 flex items-center justify-center bg-[#FBFBFD] dark:bg-[#202022] text-[12.5px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                        Loading PDF...
                      </div>
                    }
                  >
                    <PdfViewer
                      file={paneFile}
                      isElectron={isElectron}
                      compact
                      diskRevision={pdfDiskRevisions?.[paneFile.id] ?? 0}
                      onPdfBytesChanged={onPdfBytesChanged}
                      onStatsChange={onPdfStatsChange}
                      onNotify={onNotify}
                    />
                  </Suspense>
                ) : (
                  <MarkdownWorkspace
                    activeFile={paneFile}
                    workspaceNodes={workspaceNodes}
                    viewMode={viewMode}
                    splitRatio={splitRatio}
                    onChangeSplitRatio={onChangeSplitRatio}
                    syncScroll={syncScroll}
                    outlineOpen={false}
                    backlinksOpen={false}
                    editorRef={paneEditorRefs[paneIndex]}
                    onChangeContent={(val) => onChangeFileContent(paneFile.id, val)}
                    onCursorChange={(pos) => onCursorChange(paneIndex, pos)}
                    onFormatShortcut={onFormatShortcut}
                    onSaveShortcut={onSaveShortcut}
                    onUndoShortcut={onUndoShortcut}
                    onRedoShortcut={onRedoShortcut}
                    onCreateFirstNote={() => onCreateNoteInPane(paneIndex)}
                    onOpenLocalFolder={onOpenLocalFolder}
                    onOpenWikiLink={(target, heading) => onOpenWikiLink(paneIndex, target, heading)}
                    onJumpToNoteLine={onJumpToNoteLine}
                    onLinkUnlinkedMention={onLinkUnlinkedMention}
                    compact
                    hideInspector
                  />
                )
              ) : (
                <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 text-center bg-[#FAFAFC] dark:bg-[#242426]">
                  <div className="max-w-[290px] space-y-3">
                    <div className="text-[13.5px] font-medium text-[#1A1A1A] dark:text-[#EFEFEF]">
                      Pane {paneIndex + 1} is empty
                    </div>
                    <p className="text-[12px] leading-relaxed text-[#6B6B6B] dark:text-[#9A9A9A]">
                      Choose a note or flowchart from the pane header, create a new one, or drag a file from Explorer.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setOpenPickerPane(paneIndex)}
                        className="flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium bg-white dark:bg-[#2F2F32] hover:bg-[#EFEFF2] dark:hover:bg-[#38383C] text-[#1A1A1A] dark:text-[#F3F3F3] border border-black/[0.08] dark:border-white/[0.1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                        <span>Choose File</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCreateNoteInPane(paneIndex)}
                        className="flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>+ Note</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCreateFlowchartInPane(paneIndex)}
                        className="flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium bg-white dark:bg-[#2F2F32] hover:bg-[#EFEFF2] dark:hover:bg-[#38383C] text-[#0067C0] dark:text-[#60CDFF] border border-[#0067C0]/30 dark:border-[#60CDFF]/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Workflow className="w-3.5 h-3.5" />
                        <span>+ Flow</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          );
        })}

        {/* Draggable Vertical Column Divider */}
        {hasColDivider && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize split columns"
            style={{ left: `calc(${colSplit}% - 3px)` }}
            onMouseDown={(e) => {
              e.preventDefault();
              setDraggingAxis('col');
            }}
            onDoubleClick={() => setColSplit(50)}
            title="Drag to resize columns · Double-click to reset"
            className={`absolute top-0 bottom-0 w-1.5 z-20 cursor-col-resize transition-colors ${
              draggingAxis === 'col'
                ? 'bg-[#0067C0]/35 dark:bg-[#60CDFF]/35'
                : 'hover:bg-[#0067C0]/20 dark:hover:bg-[#60CDFF]/20'
            }`}
          />
        )}

        {/* Draggable Horizontal Row Divider */}
        {hasRowDivider && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize split rows"
            style={{ top: `calc(${rowSplit}% - 3px)` }}
            onMouseDown={(e) => {
              e.preventDefault();
              setDraggingAxis('row');
            }}
            onDoubleClick={() => setRowSplit(50)}
            title="Drag to resize rows · Double-click to reset"
            className={`absolute left-0 right-0 h-1.5 z-20 cursor-row-resize transition-colors ${
              draggingAxis === 'row'
                ? 'bg-[#0067C0]/35 dark:bg-[#60CDFF]/35'
                : 'hover:bg-[#0067C0]/20 dark:hover:bg-[#60CDFF]/20'
            }`}
          />
        )}
        {/* Magnetic Snap-to-Segment Drop Preview Overlay */}
        <SnapPreviewOverlay
          target={snapTarget}
          draggingFile={draggingSidebarFile}
        />
      </div>

      {/* Single Shared Right Inspector Rail synced to the Active Markdown Pane */}
      {activeValidFile && !isFlowchartFile(activeValidFile.name) && !isPdfFile(activeValidFile.name) && (
        <WorkspaceInspectorRail
          activeFile={activeValidFile}
          workspaceNodes={workspaceNodes}
          outlineOpen={outlineOpen}
          backlinksOpen={backlinksOpen}
          onJumpToHeading={handleJumpActiveHeading}
          onOpenWikiLink={(target, heading) => onOpenWikiLink(activePaneIndex, target, heading)}
          onJumpToNoteLine={onJumpToNoteLine}
          onLinkUnlinkedMention={onLinkUnlinkedMention}
        />
      )}
    </div>
  );
};
