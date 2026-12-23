import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  FilePlus2,
  FileText,
  Maximize2,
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
import { MarkdownWorkspace, WorkspaceInspectorRail } from './MarkdownWorkspace';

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
  onPdfBytesChanged,
  onPdfStatsChange,
  onNotify,
}) => {
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const [colSplit, setColSplit] = useState(50);
  const [rowSplit, setRowSplit] = useState(50);
  const [draggingAxis, setDraggingAxis] = useState<'col' | 'row' | null>(null);
  const [openPickerPane, setOpenPickerPane] = useState<number | null>(null);
  const [dragOverPane, setDragOverPane] = useState<number | null>(null);

  // Reset picker when layout changes
  useEffect(() => {
    setOpenPickerPane(null);
  }, [paneLayout]);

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

  const handlePaneDrop = useCallback(
    (e: React.DragEvent, paneIndex: number) => {
      const draggedNoteId =
        e.dataTransfer.getData('application/x-mica-note-id') ||
        e.dataTransfer.getData('text/plain');
      if (!draggedNoteId) return;
      const node = nodesMap.get(draggedNoteId);
      if (node && node.type === 'file') {
        e.preventDefault();
        e.stopPropagation();
        onSelectPaneFile(paneIndex, node.id);
      }
      setDragOverPane(null);
    },
    [nodesMap, onSelectPaneFile]
  );

  // Single-pane layout delegates directly to FlowchartView or MarkdownWorkspace with zero extra chrome
  if (paneLayout === 'single') {
    const singleFileId = paneFileIds[0] ?? null;
    const singleNode = singleFileId ? nodesMap.get(singleFileId) ?? null : null;
    const singleFile = singleNode && singleNode.type === 'file' ? singleNode : null;

    if (singleFile && isFlowchartFile(singleFile.name)) {
      return (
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
      );
    }

    if (singleFile && isPdfFile(singleFile.name)) {
      return (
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
      );
    }

    return (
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
        className="grid flex-1 min-w-0 min-h-0 relative bg-black/[0.08] dark:bg-white/[0.09] gap-px overflow-hidden"
      >
        {Array.from({ length: paneCount }, (_, paneIndex) => {
          const paneFileId = paneFileIds[paneIndex] ?? null;
          const node = paneFileId ? nodesMap.get(paneFileId) ?? null : null;
          const paneFile = node && node.type === 'file' ? node : null;
          const isActive = paneIndex === activePaneIndex;
          const isDragOver = dragOverPane === paneIndex;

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
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-mica-note-id')) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  if (dragOverPane !== paneIndex) setDragOverPane(paneIndex);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragOverPane((prev) => (prev === paneIndex ? null : prev));
                }
              }}
              onDrop={(e) => handlePaneDrop(e, paneIndex)}
              className={`flex flex-col min-w-0 min-h-0 overflow-hidden bg-white dark:bg-[#272727] relative ${
                isDragOver
                  ? 'ring-2 ring-inset ring-[#0067C0] dark:ring-[#60CDFF]'
                  : ''
              }`}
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
                    onDragEnter={(e) => {
                      if (e.dataTransfer.types.includes('application/x-mica-markdown-note-id')) {
                        setDragOverPane((prev) => (prev === paneIndex ? null : prev));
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
