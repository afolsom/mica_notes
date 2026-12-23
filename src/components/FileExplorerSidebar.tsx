import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Share2,
  Tag,
  Trash2,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
import { SortMode, StorageSource, TreeNode, WorkspaceNode } from '../types/notes';
import { extractNoteLabels } from '../utils/frontmatterUtils';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';

interface ContextMenuState {
  node: WorkspaceNode;
  x: number;
  y: number;
}

interface InlineCreationState {
  type: 'file' | 'flowchart' | 'folder';
  parentId: string | null;
}

export interface DraggingSidebarFile {
  id: string;
  name: string;
  isMarkdown: boolean;
}

interface FileExplorerSidebarProps {
  width: number;
  nodes: WorkspaceNode[];
  tree: TreeNode[];
  activeFileId: string | null;
  visiblePaneFileIds?: Set<string>;
  expandedFolders: Set<string>;
  onToggleFolder: (folderId: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  sortMode: SortMode;
  onChangeSortMode: (mode: SortMode) => void;
  onSelectFile: (fileId: string) => void;
  onOpenInSplitPane?: (fileId: string) => void;
  onFileDragStart?: (file: DraggingSidebarFile) => void;
  onFileDragEnd?: () => void;
  onCreateNode: (type: 'file' | 'flowchart' | 'folder', parentId: string | null, name: string) => void;
  onRenameNode: (nodeId: string, newName: string) => void;
  onMoveNode: (sourceId: string, targetFolderId: string | null) => void;
  onOpenMoveDialog: (node: WorkspaceNode) => void;
  onRequestDelete: (node: WorkspaceNode) => void;
  onTogglePin: (fileId: string) => void;
  onDuplicateFile: (fileId: string) => void;
  onDownloadFile: (fileId: string) => void;
  onImportFiles: (files: FileList) => void;
  onImportFolder: (files: FileList) => void;
  onExportZip: () => void;
  storageSource: StorageSource;
  localFolderName: string | null;
  onRefreshDisk: () => void;
  onDisconnectDisk: () => void;
  activeLabelFilter: string | null;
  onChangeLabelFilter: (label: string | null) => void;
  onRenameLabel: (oldLabel: string, newLabel: string) => void;
  onDeleteLabel: (label: string) => void;
  onManageNodeLabels: (fileId: string) => void;
  mindmapOpen: boolean;
  onToggleMindmap: () => void;
}

export const FileExplorerSidebar: React.FC<FileExplorerSidebarProps> = ({
  width,
  nodes,
  tree,
  activeFileId,
  visiblePaneFileIds,
  expandedFolders,
  onToggleFolder,
  onExpandAll,
  onCollapseAll,
  sortMode,
  onChangeSortMode,
  onSelectFile,
  onOpenInSplitPane,
  onFileDragStart,
  onFileDragEnd,
  onCreateNode,
  onRenameNode,
  onMoveNode,
  onOpenMoveDialog,
  onRequestDelete,
  onTogglePin,
  onDuplicateFile,
  onDownloadFile,
  onImportFiles,
  onImportFolder,
  onExportZip,
  storageSource,
  localFolderName,
  onRefreshDisk,
  onDisconnectDisk,
  activeLabelFilter,
  onChangeLabelFilter,
  onRenameLabel,
  onDeleteLabel,
  onManageNodeLabels,
  mindmapOpen,
  onToggleMindmap,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [creating, setCreating] = useState<InlineCreationState | null>(null);
  const [createValue, setCreateValue] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | '__root__' | null>(null);
  const [showImportMenu, setShowImportMenu] = useState(false);
  const [labelsExpanded, setLabelsExpanded] = useState(true);
  const [renamingLabel, setRenamingLabel] = useState<string | null>(null);
  const [labelRenameDraft, setLabelRenameDraft] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const importMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeMenus = (e: MouseEvent) => {
      setContextMenu(null);
      if (importMenuRef.current && !importMenuRef.current.contains(e.target as Node)) {
        setShowImportMenu(false);
      }
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  const fileLabelsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const node of nodes) {
      if (node.type === 'file') {
        map.set(node.id, extractNoteLabels(node.content ?? ''));
      }
    }
    return map;
  }, [nodes]);

  const workspaceLabels = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    fileLabelsMap.forEach((labels) => {
      for (const label of labels) {
        const key = label.toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { label, count: 1 });
        }
      }
    });
    return Array.from(counts.values()).sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [fileLabelsMap]);

  const pinnedFiles = useMemo(
    () =>
      nodes
        .filter((n) => n.type === 'file' && n.pinned)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [nodes]
  );

  const searchResults = useMemo(() => {
    const rawQ = searchQuery.trim().toLowerCase();
    const q = rawQ.startsWith('#') ? rawQ.slice(1) : rawQ;
    const filterKey = activeLabelFilter?.toLowerCase() ?? null;
    if (!q && !filterKey) return null;

    return nodes
      .filter((n) => {
        const labels = n.type === 'file' ? fileLabelsMap.get(n.id) ?? [] : [];
        if (filterKey) {
          if (n.type !== 'file') return false;
          if (!labels.some((l) => l.toLowerCase() === filterKey)) return false;
        }
        if (!q) return true;
        if (n.type === 'folder') return n.name.toLowerCase().includes(q);
        return (
          n.name.toLowerCase().includes(q) ||
          n.id.toLowerCase().includes(q) ||
          labels.some((l) => l.toLowerCase().includes(q)) ||
          (n.content ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (q) {
          const aNameMatch = a.name.toLowerCase().includes(q) ? 0 : 1;
          const bNameMatch = b.name.toLowerCase().includes(q) ? 0 : 1;
          if (aNameMatch !== bNameMatch) return aNameMatch - bNameMatch;
        }
        return a.name.localeCompare(b.name);
      });
  }, [nodes, searchQuery, activeLabelFilter, fileLabelsMap]);

  const totalFiles = useMemo(() => nodes.filter((n) => n.type === 'file').length, [nodes]);
  const totalFolders = useMemo(() => nodes.filter((n) => n.type === 'folder').length, [nodes]);

  const startCreating = (type: 'file' | 'flowchart' | 'folder', parentId: string | null) => {
    if (parentId && !expandedFolders.has(parentId)) {
      onToggleFolder(parentId);
    }
    setCreating({ type, parentId });
    setCreateValue('');
  };

  const commitCreation = () => {
    if (!creating) return;
    const trimmed = createValue.trim();
    if (trimmed) {
      onCreateNode(creating.type, creating.parentId, trimmed);
    }
    setCreating(null);
    setCreateValue('');
  };

  const startRename = (node: WorkspaceNode) => {
    setRenamingId(node.id);
    setRenameValue(node.name);
    setContextMenu(null);
  };

  const commitRename = () => {
    if (!renamingId) return;
    const trimmed = renameValue.trim();
    if (trimmed) {
      onRenameNode(renamingId, trimmed);
    }
    setRenamingId(null);
    setRenameValue('');
  };

  const openContextMenu = (e: React.MouseEvent, node: WorkspaceNode) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 200;
    const menuHeight = node.type === 'folder' ? 210 : 250;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 12);
    setContextMenu({ node, x, y });
  };

  const handleDragStart = (e: React.DragEvent, node: WorkspaceNode) => {
    setDraggedId(node.id);
    e.dataTransfer.setData('text/plain', node.id);
    if (node.type === 'file') {
      const isMarkdown = !isFlowchartFile(node.name) && !isPdfFile(node.name);
      e.dataTransfer.setData('application/x-mica-note-id', node.id);
      if (isMarkdown) {
        e.dataTransfer.setData('application/x-mica-markdown-note-id', node.id);
      }
      onFileDragStart?.({ id: node.id, name: node.name, isMarkdown });
    }
    e.dataTransfer.effectAllowed = 'all';
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDropTargetId(null);
    onFileDragEnd?.();
  };

  const canDropInto = (sourceId: string | null, targetFolderId: string | null): boolean => {
    if (!sourceId) return false;
    if (sourceId === targetFolderId) return false;
    if (targetFolderId && targetFolderId.startsWith(`${sourceId}/`)) return false;
    return true;
  };

  const handleDropOnTarget = (e: React.DragEvent, targetFolderId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    const sourceId = draggedId || e.dataTransfer.getData('text/plain');
    if (sourceId && canDropInto(sourceId, targetFolderId)) {
      onMoveNode(sourceId, targetFolderId);
    }
    setDraggedId(null);
    setDropTargetId(null);
    onFileDragEnd?.();
  };

  const renderInlineCreator = (depth: number) => {
    if (!creating) return null;
    return (
      <div
        className="flex items-center gap-2 py-1 pr-2 my-0.5 rounded-md bg-white dark:bg-[#2F2F2F] border border-[#0067C0] dark:border-[#60CDFF]"
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
      >
        {creating.type === 'folder' ? (
          <Folder className="w-4 h-4 text-[#D99B26] dark:text-[#F4C152] shrink-0" />
        ) : creating.type === 'flowchart' ? (
          <Workflow className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
        ) : (
          <FileText className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
        )}
        <input
          autoFocus
          type="text"
          value={createValue}
          onChange={(e) => setCreateValue(e.target.value)}
          placeholder={
            creating.type === 'folder'
              ? 'Folder name'
              : creating.type === 'flowchart'
              ? 'Flowchart name.flow'
              : 'Note name.md'
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCreation();
            } else if (e.key === 'Escape') {
              setCreating(null);
              setCreateValue('');
            }
          }}
          onBlur={commitCreation}
          className="w-full text-[13px] bg-transparent outline-none text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A]"
        />
      </div>
    );
  };

  const renderTreeNodes = (items: TreeNode[], depth = 0): React.ReactNode => {
    return items.map((node) => {
      const isFolder = node.type === 'folder';
      const isExpanded = expandedFolders.has(node.id);
      const isActive = node.id === activeFileId;
      const isRenaming = renamingId === node.id;
      const isDropTarget = dropTargetId === node.id && isFolder;

      return (
        <div key={node.id}>
          <div
            draggable={!isRenaming}
            onDragStart={(e) => handleDragStart(e, node)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => {
              if (!isFolder) return;
              if (canDropInto(draggedId, node.id)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropTargetId !== node.id) setDropTargetId(node.id);
              }
            }}
            onDragLeave={() => {
              if (dropTargetId === node.id) setDropTargetId(null);
            }}
            onDrop={(e) => {
              if (isFolder) handleDropOnTarget(e, node.id);
            }}
            onContextMenu={(e) => openContextMenu(e, node)}
            onClick={() => {
              if (isRenaming) return;
              if (isFolder) {
                onToggleFolder(node.id);
              } else {
                onSelectFile(node.id);
              }
            }}
            className={`group relative flex items-center gap-1.5 h-8 pr-1.5 rounded-md text-[13px] cursor-pointer transition-colors select-none ${
              isDropTarget
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/15 ring-1 ring-[#0067C0] dark:ring-[#60CDFF]'
                : isActive
                ? 'bg-black/[0.065] dark:bg-white/[0.095] text-[#1A1A1A] dark:text-[#FFFFFF] font-medium'
                : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.055]'
            }`}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
          >
            {/* Windows 11 active navigation indicator pill */}
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute left-0.5 top-2 bottom-2 w-[3px] rounded-full bg-[#0067C0] dark:bg-[#60CDFF]"
              />
            )}

            {isFolder ? (
              <span className="flex items-center justify-center w-4 h-4 text-[#767676] dark:text-[#969696] shrink-0">
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </span>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            {isFolder ? (
              isExpanded ? (
                <FolderOpen className="w-4 h-4 text-[#D99B26] dark:text-[#F4C152] shrink-0" />
              ) : (
                <Folder className="w-4 h-4 text-[#D99B26] dark:text-[#F4C152] shrink-0" />
              )
            ) : isFlowchartFile(node.name) ? (
              <Workflow
                className={`w-4 h-4 shrink-0 ${
                  isActive
                    ? 'text-[#0067C0] dark:text-[#60CDFF]'
                    : visiblePaneFileIds?.has(node.id)
                    ? 'text-[#0067C0]/75 dark:text-[#60CDFF]/80'
                    : 'text-[#0067C0]/75 dark:text-[#60CDFF]/75'
                }`}
              />
            ) : isPdfFile(node.name) ? (
              <BookOpen
                className={`w-4 h-4 shrink-0 ${
                  isActive
                    ? 'text-[#C2410C] dark:text-[#FB923C]'
                    : visiblePaneFileIds?.has(node.id)
                    ? 'text-[#C2410C]/80 dark:text-[#FB923C]/80'
                    : 'text-[#9A5B40] dark:text-[#B98569]'
                }`}
              />
            ) : (
              <FileText
                className={`w-4 h-4 shrink-0 ${
                  isActive
                    ? 'text-[#0067C0] dark:text-[#60CDFF]'
                    : visiblePaneFileIds?.has(node.id)
                    ? 'text-[#0067C0]/70 dark:text-[#60CDFF]/75'
                    : 'text-[#6E6E6E] dark:text-[#8E8E8E]'
                }`}
              />
            )}

            {isRenaming ? (
              <input
                autoFocus
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename();
                  } else if (e.key === 'Escape') {
                    setRenamingId(null);
                  }
                }}
                onBlur={commitRename}
                className="flex-1 min-w-0 px-1.5 py-0.5 text-[13px] rounded bg-white dark:bg-[#1E1E1E] border border-[#0067C0] dark:border-[#60CDFF] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none"
              />
            ) : (
              <span className="truncate flex-1">{node.name}</span>
            )}

            {!isRenaming && (
              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                {isFolder && (
                  <button
                    type="button"
                    title="New note in folder"
                    aria-label={`New note inside ${node.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startCreating('file', node.id);
                    }}
                    className="flex items-center justify-center w-6 h-6 rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#5C5C5C] dark:text-[#B4B4B4]"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title="More actions"
                  aria-label={`Actions for ${node.name}`}
                  onClick={(e) => openContextMenu(e, node)}
                  className="flex items-center justify-center w-6 h-6 rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#5C5C5C] dark:text-[#B4B4B4]"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {isFolder && isExpanded && (
            <div>
              {creating?.parentId === node.id && renderInlineCreator(depth + 1)}
              {renderTreeNodes(node.children, depth + 1)}
              {node.children.length === 0 && creating?.parentId !== node.id && (
                <div
                  className="py-1 text-[12px] text-[#8A8A8A] dark:text-[#787878] italic select-none"
                  style={{ paddingLeft: `${(depth + 1) * 14 + 28}px` }}
                >
                  Empty folder
                </div>
              )}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <aside
      style={{ width: `${width}px` }}
      className="flex flex-col h-full shrink-0 border-r border-black/[0.07] dark:border-white/[0.07] bg-[#F6F6F8]/80 dark:bg-[#222224]/85 select-none"
    >
      {/* Hidden native inputs for reliable local file & folder import */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".md,.markdown,.txt,.flow,.flow.json,.pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onImportFolder(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Search & Explorer Command Strip */}
      <div className="p-3 space-y-2.5 border-b border-black/[0.06] dark:border-white/[0.06]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#767676] dark:text-[#8E8E8E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes and folders"
            aria-label="Search notes and folders"
            className="w-full h-8 pl-8 pr-7 text-[13px] rounded-md bg-white dark:bg-[#2B2B2E] border border-black/[0.09] dark:border-white/[0.09] border-b-black/[0.18] dark:border-b-white/[0.18] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#767676] dark:placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF] transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#767676] hover:text-[#1A1A1A] dark:hover:text-white"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Explorer Actions Bar */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 min-w-0">
            <button
              type="button"
              onClick={() => startCreating('file', null)}
              title="New Markdown Note"
              aria-label="New Markdown Note"
              className="flex items-center gap-1 h-7 px-1.5 rounded-md text-[12px] font-medium text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
              <span>+ Note</span>
            </button>
            <button
              type="button"
              onClick={() => startCreating('flowchart', null)}
              title="New Flowchart (.flow)"
              aria-label="New Flowchart"
              className="flex items-center gap-1 h-7 px-1.5 rounded-md text-[12px] font-medium text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Workflow className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
              <span>+ Flow</span>
            </button>
            <button
              type="button"
              onClick={() => startCreating('folder', null)}
              title="New Folder"
              aria-label="New Folder"
              className="flex items-center justify-center w-7 h-7 rounded-md text-[#333333] dark:text-[#E2E2E2] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#D99B26] dark:text-[#F4C152]" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 relative shrink-0" ref={importMenuRef}>
            <button
              type="button"
              onClick={onToggleMindmap}
              title={mindmapOpen ? 'Close Mindmap' : 'Open Backlink Mindmap'}
              aria-label="Toggle Backlink Mindmap"
              className={`flex items-center justify-center w-7 h-7 rounded-md transition-colors cursor-pointer ${
                mindmapOpen
                  ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.055] dark:hover:bg-white/[0.08]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onChangeSortMode(sortMode === 'name' ? 'updated' : 'name')}
              title={sortMode === 'name' ? 'Sorted by Name (A–Z). Click for Recently Modified.' : 'Sorted by Recently Modified. Click for Name (A–Z).'}
              aria-label="Toggle sort order"
              className="flex items-center justify-center w-7 h-7 rounded-md text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] transition-colors"
            >
              {sortMode === 'name' ? (
                <ArrowDownAZ className="w-3.5 h-3.5" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowImportMenu((prev) => !prev);
              }}
              title="Import or Export Local Files"
              aria-label="Import or export local files"
              className="flex items-center justify-center w-7 h-7 rounded-md text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
            </button>

            {showImportMenu && (
              <div className="absolute right-0 top-8 w-52 py-1 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-lg z-40">
                <button
                  type="button"
                  onClick={() => {
                    setShowImportMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <FileText className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                  <span>Import .md / .flow / .pdf Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowImportMenu(false);
                    folderInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#D99B26] dark:text-[#F4C152]" />
                  <span>Import Local Folder</span>
                </button>
                <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.07]" />
                <button
                  type="button"
                  onClick={() => {
                    setShowImportMenu(false);
                    onExportZip();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[12.5px] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <Download className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  <span>Export Workspace (.zip)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Explorer Tree Area */}
      <div
        className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4"
        onDragOver={(e) => {
          if (draggedId) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetId !== '__root__') setDropTargetId('__root__');
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropTargetId(null);
        }}
        onDrop={(e) => handleDropOnTarget(e, null)}
      >
        {/* Labels Browser Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-1">
            <button
              type="button"
              onClick={() => setLabelsExpanded((prev) => !prev)}
              className="flex items-center gap-1 text-[11.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A] hover:text-[#1A1A1A] dark:hover:text-white transition-colors cursor-pointer"
            >
              {labelsExpanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>Labels</span>
            </button>
            {activeLabelFilter && (
              <button
                type="button"
                onClick={() => onChangeLabelFilter(null)}
                className="text-[11px] text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>

          {labelsExpanded && (
            workspaceLabels.length === 0 ? (
              <div className="px-2.5 py-1 text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                No labels yet
              </div>
            ) : (
              <div className="space-y-0.5">
                {workspaceLabels.map(({ label, count }) => {
                  const isSelected = activeLabelFilter?.toLowerCase() === label.toLowerCase();
                  const isRenamingThis = renamingLabel === label;
                  return (
                    <div
                      key={label}
                      onClick={() => {
                        if (isRenamingThis) return;
                        onChangeLabelFilter(isSelected ? null : label);
                      }}
                      className={`group flex items-center gap-2 h-7 px-2.5 rounded-md text-[12.5px] cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] font-medium'
                          : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.055]'
                      }`}
                    >
                      <Tag
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected
                            ? 'text-[#0067C0] dark:text-[#60CDFF]'
                            : 'text-[#767676] dark:text-[#8E8E8E]'
                        }`}
                      />
                      {isRenamingThis ? (
                        <input
                          autoFocus
                          type="text"
                          value={labelRenameDraft}
                          onChange={(e) => setLabelRenameDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const next = labelRenameDraft.trim();
                              if (next && next !== label) {
                                onRenameLabel(label, next);
                              }
                              setRenamingLabel(null);
                            } else if (e.key === 'Escape') {
                              setRenamingLabel(null);
                            }
                          }}
                          onBlur={() => {
                            const next = labelRenameDraft.trim();
                            if (next && next !== label) {
                              onRenameLabel(label, next);
                            }
                            setRenamingLabel(null);
                          }}
                          className="flex-1 min-w-0 px-1.5 py-0.5 text-[12px] rounded bg-white dark:bg-[#1E1E20] border border-[#0067C0] dark:border-[#60CDFF] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none"
                        />
                      ) : (
                        <>
                          <span className="truncate flex-1">{label}</span>
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                            <button
                              type="button"
                              title={`Rename label "${label}"`}
                              aria-label={`Rename label ${label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingLabel(label);
                                setLabelRenameDraft(label);
                              }}
                              className="p-0.5 rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#6B6B6B] dark:text-[#B4B4B4] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title={`Remove "${label}" from all notes`}
                              aria-label={`Delete label ${label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteLabel(label);
                              }}
                              className="p-0.5 rounded hover:bg-[#C42B1C]/12 dark:hover:bg-[#FF99A4]/15 text-[#6B6B6B] dark:text-[#B4B4B4] hover:text-[#C42B1C] dark:hover:text-[#FF99A4] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                          <span className="text-[11px] text-[#767676] dark:text-[#8E8E8E] tabular-nums shrink-0">
                            {count}
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>

        {/* Search or Label-Filtered Results Mode */}
        {searchResults !== null ? (
          <div>
            <div className="flex items-center justify-between px-2 mb-1.5">
              <span className="text-[11.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
                {activeLabelFilter && !searchQuery.trim()
                  ? `Labeled "${activeLabelFilter}" (${searchResults.length})`
                  : `Matches (${searchResults.length})`}
              </span>
              {activeLabelFilter && (
                <button
                  type="button"
                  onClick={() => onChangeLabelFilter(null)}
                  className="text-[11px] text-[#0067C0] dark:text-[#60CDFF] hover:underline shrink-0 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            {searchResults.length === 0 ? (
              <div className="px-2 py-6 text-center text-[12.5px] text-[#767676] dark:text-[#8E8E8E]">
                {activeLabelFilter && !searchQuery.trim()
                  ? `No notes with label "${activeLabelFilter}"`
                  : `No notes match "${searchQuery}"`}
              </div>
            ) : (
              <div className="space-y-0.5">
                {searchResults.map((node) => {
                  const isActive = node.id === activeFileId;
                  const nodeLabels = node.type === 'file' ? fileLabelsMap.get(node.id) ?? [] : [];
                  const metaLine = [
                    node.parentId,
                    nodeLabels.length > 0 ? nodeLabels.join(', ') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <button
                      key={node.id}
                      type="button"
                      draggable={node.type === 'file'}
                      onDragStart={
                        node.type === 'file' ? (e) => handleDragStart(e, node) : undefined
                      }
                      onDragEnd={node.type === 'file' ? handleDragEnd : undefined}
                      onClick={() => {
                        if (node.type === 'file') {
                          onSelectFile(node.id);
                        } else {
                          setSearchQuery('');
                          if (!expandedFolders.has(node.id)) onToggleFolder(node.id);
                        }
                      }}
                      className={`w-full flex flex-col items-start px-2.5 py-1.5 rounded-md text-left transition-colors ${
                        isActive
                          ? 'bg-black/[0.065] dark:bg-white/[0.095] text-[#1A1A1A] dark:text-white'
                          : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.055]'
                      }`}
                    >
                      <div className="flex items-center gap-2 w-full">
                        {node.type === 'folder' ? (
                          <Folder className="w-3.5 h-3.5 text-[#D99B26] dark:text-[#F4C152] shrink-0" />
                        ) : isFlowchartFile(node.name) ? (
                          <Workflow className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                        ) : isPdfFile(node.name) ? (
                          <BookOpen className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C] shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                        )}
                        <span className="text-[13px] font-medium truncate">{node.name}</span>
                      </div>
                      {metaLine && (
                        <span className="text-[11px] text-[#767676] dark:text-[#8A8A8A] pl-5.5 truncate w-full">
                          {metaLine}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Pinned Section */}
            {pinnedFiles.length > 0 && (
              <div>
                <div className="flex items-center justify-between px-2 mb-1">
                  <span className="text-[11.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A]">
                    Pinned
                  </span>
                </div>
                <div className="space-y-0.5">
                  {pinnedFiles.map((file) => {
                    const isActive = file.id === activeFileId;
                    return (
                      <div
                        key={`pin-${file.id}`}
                        draggable
                        onDragStart={(e) => handleDragStart(e, file)}
                        onDragEnd={handleDragEnd}
                        onClick={() => onSelectFile(file.id)}
                        onContextMenu={(e) => openContextMenu(e, file)}
                        className={`group flex items-center gap-2 h-8 px-2.5 rounded-md text-[13px] cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-black/[0.065] dark:bg-white/[0.095] text-[#1A1A1A] dark:text-white font-medium'
                            : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.055]'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                        <span className="truncate flex-1">{file.name}</span>
                        <button
                          type="button"
                          title="Unpin note"
                          aria-label={`Unpin ${file.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePin(file.id);
                          }}
                          className="opacity-0 group-hover:opacity-80 hover:opacity-100 p-1 rounded hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#767676]"
                        >
                          <PinOff className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Main Folder Tree */}
            <div>
              <div className="flex items-center justify-between px-2 mb-1">
                <span className="text-[11.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A]">
                  {localFolderName || 'All Files'}
                </span>
                <div className="flex items-center gap-1 text-[11px] text-[#767676] dark:text-[#8A8A8A]">
                  <button
                    type="button"
                    onClick={onExpandAll}
                    className="hover:text-[#1A1A1A] dark:hover:text-white transition-colors px-1"
                  >
                    Expand
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onCollapseAll}
                    className="hover:text-[#1A1A1A] dark:hover:text-white transition-colors px-1"
                  >
                    Collapse
                  </button>
                </div>
              </div>

              {draggedId && (
                <div
                  className={`mx-1 mb-1.5 px-2.5 py-1.5 rounded-md text-[11.5px] border border-dashed text-center transition-colors ${
                    dropTargetId === '__root__'
                      ? 'border-[#0067C0] dark:border-[#60CDFF] bg-[#0067C0]/10 dark:bg-[#60CDFF]/12 text-[#0067C0] dark:text-[#60CDFF]'
                      : 'border-black/[0.15] dark:border-white/[0.15] text-[#6B6B6B] dark:text-[#9A9A9A]'
                  }`}
                >
                  Drop here to move to root folder
                </div>
              )}

              {creating?.parentId === null && renderInlineCreator(0)}

              {tree.length === 0 && !creating ? (
                <div className="px-3 py-8 text-center space-y-2.5">
                  <p className="text-[12.5px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                    This folder has no Markdown notes yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => startCreating('file', null)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Create First Note</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-0.5">{renderTreeNodes(tree)}</div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Quiet Workspace Summary Footer */}
      <div className="px-3 py-2.5 border-t border-black/[0.06] dark:border-white/[0.06] text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] space-y-1.5">
        <div className="flex items-center justify-between tabular-nums">
          <span>
            {totalFiles} {totalFiles === 1 ? 'file' : 'files'} · {totalFolders}{' '}
            {totalFolders === 1 ? 'folder' : 'folders'}
          </span>
          {storageSource === 'disk' || storageSource === 'electron' ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefreshDisk}
                title="Reload files from local disk folder"
                aria-label="Reload from disk"
                className="p-1 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-[#444444] dark:text-[#CCCCCC]"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onDisconnectDisk}
                title="Disconnect local folder and return to Browser Workspace"
                className="text-[11px] hover:text-[#1A1A1A] dark:hover:text-white underline-offset-2 hover:underline"
              >
                Close folder
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onExportZip}
              className="text-[11.5px] text-[#0067C0] dark:text-[#60CDFF] hover:underline underline-offset-2"
            >
              Export .zip
            </button>
          )}
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed w-48 py-1 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl z-50 text-[12.5px]"
        >
          {contextMenu.node.type === 'folder' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  startCreating('file', id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                <span>New Note Inside</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  startCreating('flowchart', id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <Workflow className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                <span>New Flowchart Inside</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  startCreating('folder', id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#D99B26] dark:text-[#F4C152]" />
                <span>New Subfolder</span>
              </button>
              <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.07]" />
            </>
          )}

          <button
            type="button"
            onClick={() => startRename(contextMenu.node)}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Pencil className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
            <span>Rename</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.node;
              setContextMenu(null);
              onOpenMoveDialog(target);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <FolderInput className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
            <span>Move to Folder...</span>
          </button>

          {contextMenu.node.type === 'file' && (
            <>
              {onOpenInSplitPane && (
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.node.id;
                    setContextMenu(null);
                    onOpenInSplitPane(id);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <Columns2 className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  <span>Open in Split Pane</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  onTogglePin(id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                {contextMenu.node.pinned ? (
                  <>
                    <PinOff className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                    <span>Unpin Note</span>
                  </>
                ) : (
                  <>
                    <Pin className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                    <span>Pin to Top</span>
                  </>
                )}
              </button>

              {!isFlowchartFile(contextMenu.node.name) && !isPdfFile(contextMenu.node.name) && (
                <button
                  type="button"
                  onClick={() => {
                    const id = contextMenu.node.id;
                    setContextMenu(null);
                    onManageNodeLabels(id);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <Tag className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                  <span>Add / Edit Labels</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  onDuplicateFile(id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <Copy className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                <span>Duplicate</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const id = contextMenu.node.id;
                  setContextMenu(null);
                  onDownloadFile(id);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <Download className="w-3.5 h-3.5 text-[#5C5C5C] dark:text-[#A8A8A8]" />
                <span>
                  {isPdfFile(contextMenu.node.name)
                    ? 'Download .pdf'
                    : isFlowchartFile(contextMenu.node.name)
                    ? 'Download .flow'
                    : 'Download .md'}
                </span>
              </button>
            </>
          )}

          <div className="my-1 border-t border-black/[0.07] dark:border-white/[0.07]" />

          <button
            type="button"
            onClick={() => {
              const target = contextMenu.node;
              setContextMenu(null);
              onRequestDelete(target);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[#C42B1C] dark:text-[#FF99A4] hover:bg-[#C42B1C]/[0.08] dark:hover:bg-[#FF99A4]/[0.12]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </aside>
  );
};
