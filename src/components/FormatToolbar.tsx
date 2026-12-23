import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bold,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code,
  Code2,
  Columns2,
  Download,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  Italic,
  LayoutGrid,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  ListTree,
  Minus,
  Network,
  PenLine,
  Quote,
  Redo2,
  Rows2,
  Save,
  Share2,
  Sigma,
  Square,
  Strikethrough,
  Table,
  Undo2,
} from 'lucide-react';
import { PaneLayout, ViewMode, WorkspaceNode } from '../types/notes';
import { CODE_LANGUAGES } from '../utils/codeLanguages';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';
import { FormatAction } from '../utils/markdownUtils';

interface FormatToolbarProps {
  activeFile: WorkspaceNode | null;
  rootLabel: string;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  viewMode: ViewMode;
  paneLayout: PaneLayout;
  syncScroll: boolean;
  outlineOpen: boolean;
  backlinksOpen: boolean;
  backlinksCount: number;
  mindmapOpen: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFormat: (action: FormatAction, option?: string) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangePaneLayout: (layout: PaneLayout) => void;
  onToggleSyncScroll: () => void;
  onToggleOutline: () => void;
  onToggleBacklinks: () => void;
  onToggleMindmap: () => void;
  onSaveNow: () => void;
  onDownloadActive: () => void;
  onRenameActive: (newName: string) => void;
  onOpenMathEditor: () => void;
  onOpenLinkEditor: () => void;
  onOpenNoteLinkDialog: () => void;
  datePickerOpen: boolean;
  onOpenDatePicker: (anchorRect: DOMRect) => void;
}

interface ToolbarButtonProps {
  label: string;
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}

const ToolbarButton: React.FC<ToolbarButtonProps> = ({
  label,
  shortcut,
  onClick,
  disabled = false,
  active = false,
  children,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    title={shortcut ? `${label} (${shortcut})` : label}
    aria-label={label}
    className={`flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] ${
      disabled
        ? 'opacity-35 cursor-not-allowed text-[#5C5C5C] dark:text-[#9A9A9A]'
        : active
        ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
        : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] cursor-pointer'
    }`}
  >
    {children}
  </button>
);

const Divider = () => (
  <div
    aria-hidden="true"
    className="w-px h-4 mx-1 bg-black/[0.1] dark:bg-white/[0.1] shrink-0"
  />
);

export const FormatToolbar: React.FC<FormatToolbarProps> = ({
  activeFile,
  rootLabel,
  isDirty,
  canUndo,
  canRedo,
  viewMode,
  paneLayout,
  syncScroll,
  outlineOpen,
  backlinksOpen,
  backlinksCount,
  mindmapOpen,
  onUndo,
  onRedo,
  onFormat,
  onChangeViewMode,
  onChangePaneLayout,
  onToggleSyncScroll,
  onToggleOutline,
  onToggleBacklinks,
  onToggleMindmap,
  onSaveNow,
  onDownloadActive,
  onRenameActive,
  onOpenMathEditor,
  onOpenLinkEditor,
  onOpenNoteLinkDialog,
  datePickerOpen,
  onOpenDatePicker,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [showCodeLangMenu, setShowCodeLangMenu] = useState(false);
  const [langFilter, setLangFilter] = useState('');
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const codeMenuRef = useRef<HTMLDivElement>(null);
  const codeBtnRef = useRef<HTMLButtonElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showCodeLangMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (codeMenuRef.current && !codeMenuRef.current.contains(e.target as Node)) {
        setShowCodeLangMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showCodeLangMenu]);

  const filteredLanguages = useMemo(() => {
    const q = langFilter.trim().toLowerCase();
    if (!q) return CODE_LANGUAGES;
    return CODE_LANGUAGES.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.aliases?.some((a) => a.toLowerCase().includes(q))
    );
  }, [langFilter]);

  const pathSegments = activeFile ? activeFile.id.split('/') : [];
  const folderSegments = pathSegments.slice(0, -1);
  const isFlowchartActive = Boolean(activeFile && isFlowchartFile(activeFile.name));
  const isPdfActive = Boolean(activeFile && isPdfFile(activeFile.name));
  const hideMarkdownToolbar = isFlowchartActive || isPdfActive;
  const disabledFormatting = !activeFile || viewMode === 'preview' || hideMarkdownToolbar;

  const beginTitleEdit = () => {
    if (!activeFile) return;
    setTitleDraft(activeFile.name);
    setEditingTitle(true);
  };

  const commitTitleEdit = () => {
    if (activeFile && titleDraft.trim() && titleDraft.trim() !== activeFile.name) {
      onRenameActive(titleDraft.trim());
    }
    setEditingTitle(false);
  };

  return (
    <div className="bg-white dark:bg-[#272727] border-b border-black/[0.07] dark:border-white/[0.07] shrink-0 select-none">
      {/* Row 1: Contextual Path Breadcrumb & File Actions */}
      <div
        className={`flex items-center justify-between gap-4 h-10 px-4 ${
          hideMarkdownToolbar ? '' : 'border-b border-black/[0.05] dark:border-white/[0.05]'
        }`}
      >
        <div className="flex items-center gap-1 min-w-0 text-[12.5px] text-[#6B6B6B] dark:text-[#9E9E9E]">
          <span className="truncate max-w-[140px] shrink-0">{rootLabel}</span>
          {folderSegments.map((seg, i) => (
            <React.Fragment key={`${seg}-${i}`}>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
              <span className="truncate max-w-[150px]">{seg}</span>
            </React.Fragment>
          ))}
          {activeFile && (
            <>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
              {editingTitle ? (
                <input
                  autoFocus
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitTitleEdit();
                    } else if (e.key === 'Escape') {
                      setEditingTitle(false);
                    }
                  }}
                  onBlur={commitTitleEdit}
                  className="px-1.5 py-0.5 text-[12.5px] font-medium rounded bg-[#F3F3F3] dark:bg-[#1E1E1E] border border-[#0067C0] dark:border-[#60CDFF] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none min-w-[140px]"
                />
              ) : (
                <button
                  type="button"
                  onClick={beginTitleEdit}
                  title="Click to rename file"
                  className="font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:text-[#0067C0] dark:hover:text-[#60CDFF] truncate px-1 py-0.5 rounded hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-text"
                >
                  {activeFile.name}
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Split-Screen Grid Layout Selector (1, 2 Vertical, 2 Horizontal, 2×2 Grid) */}
          <div
            role="group"
            aria-label="Split-screen layout"
            className="flex items-center p-0.5 rounded-lg bg-[#F0F0F2] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06] shrink-0"
          >
            {(
              [
                {
                  id: 'single',
                  label: '1',
                  title: 'Single view (1 pane)',
                  icon: Square,
                },
                {
                  id: 'vertical',
                  label: '2V',
                  title: '2 panes side by side (vertical split)',
                  icon: Columns2,
                },
                {
                  id: 'horizontal',
                  label: '2H',
                  title: '2 panes stacked (horizontal split)',
                  icon: Rows2,
                },
                {
                  id: 'grid',
                  label: '4',
                  title: '4 panes in a 2×2 square grid',
                  icon: LayoutGrid,
                },
              ] as const
            ).map(({ id, label, title, icon: Icon }) => {
              const active = paneLayout === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangePaneLayout(id)}
                  title={title}
                  aria-label={title}
                  aria-pressed={active}
                  className={`flex items-center gap-1 h-6 px-2 rounded-md text-[11.5px] font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#343438] text-[#0067C0] dark:text-[#60CDFF] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden md:inline tabular-nums">{label}</span>
                </button>
              );
            })}
          </div>

          {isFlowchartActive && (
            <button
              type="button"
              onClick={onToggleMindmap}
              title={mindmapOpen ? 'Return to Editor' : 'Open Backlink Mindmap'}
              aria-label="Open Backlink Mindmap"
              className={`flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mindmapOpen
                  ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Mindmap</span>
            </button>
          )}

          {activeFile && (
            <>
              <div
                aria-hidden="true"
                className="w-px h-4 bg-black/[0.1] dark:bg-white/[0.1] shrink-0"
              />

              <button
                type="button"
                onClick={onSaveNow}
                title={
                  isPdfActive
                    ? 'Save PDF (Ctrl+S)'
                    : isFlowchartActive
                    ? 'Save flowchart (Ctrl+S)'
                    : 'Save note (Ctrl+S)'
                }
                className={`flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isDirty
                    ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/18 dark:hover:bg-[#60CDFF]/22'
                    : 'text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-black/[0.045] dark:hover:bg-white/[0.06]'
                }`}
              >
                {isDirty ? <Save className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                <span>{isDirty ? 'Save' : 'Saved'}</span>
              </button>

              <button
                type="button"
                onClick={onDownloadActive}
                title={
                  isPdfActive
                    ? 'Download .pdf file with annotations'
                    : isFlowchartActive
                    ? 'Download .flow file'
                    : 'Download .md file'
                }
                className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {isPdfActive
                    ? 'Download .pdf'
                    : isFlowchartActive
                    ? 'Download .flow'
                    : 'Download .md'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Row 2: Markdown Formatting Command Bar & View Controls (hidden for .flow and .pdf files) */}
      {!hideMarkdownToolbar && (
      <div className="flex items-center justify-between gap-3 px-3 py-1.5 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-0.5 shrink-0">
          <ToolbarButton
            label="Undo"
            shortcut="Ctrl+Z"
            disabled={!activeFile || !canUndo}
            onClick={onUndo}
          >
            <Undo2 className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Redo"
            shortcut="Ctrl+Y"
            disabled={!activeFile || !canRedo}
            onClick={onRedo}
          >
            <Redo2 className="w-4 h-4" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            label="Heading 1"
            disabled={disabledFormatting}
            onClick={() => onFormat('h1')}
          >
            <Heading1 className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Heading 2"
            disabled={disabledFormatting}
            onClick={() => onFormat('h2')}
          >
            <Heading2 className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Heading 3"
            disabled={disabledFormatting}
            onClick={() => onFormat('h3')}
          >
            <Heading3 className="w-4 h-4" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            label="Bold"
            shortcut="Ctrl+B"
            disabled={disabledFormatting}
            onClick={() => onFormat('bold')}
          >
            <Bold className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Italic"
            shortcut="Ctrl+I"
            disabled={disabledFormatting}
            onClick={() => onFormat('italic')}
          >
            <Italic className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Strikethrough"
            disabled={disabledFormatting}
            onClick={() => onFormat('strikethrough')}
          >
            <Strikethrough className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Inline Code"
            disabled={disabledFormatting}
            onClick={() => onFormat('inlineCode')}
          >
            <Code className="w-4 h-4" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            label="Bulleted List"
            disabled={disabledFormatting}
            onClick={() => onFormat('bulletList')}
          >
            <List className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Numbered List"
            disabled={disabledFormatting}
            onClick={() => onFormat('numberedList')}
          >
            <ListOrdered className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Task Checklist"
            disabled={disabledFormatting}
            onClick={() => onFormat('taskList')}
          >
            <CheckSquare className="w-4 h-4" />
          </ToolbarButton>

          <Divider />

          <ToolbarButton
            label="Blockquote"
            disabled={disabledFormatting}
            onClick={() => onFormat('quote')}
          >
            <Quote className="w-4 h-4" />
          </ToolbarButton>
          <div ref={codeMenuRef} className="relative flex items-center shrink-0">
            <button
              ref={codeBtnRef}
              type="button"
              disabled={disabledFormatting}
              onClick={() => {
                if (!showCodeLangMenu && codeBtnRef.current) {
                  const rect = codeBtnRef.current.getBoundingClientRect();
                  setMenuPos({
                    left: Math.min(rect.left, window.innerWidth - 220),
                    top: rect.bottom + 6,
                  });
                  setLangFilter('');
                }
                setShowCodeLangMenu((prev) => !prev);
              }}
              title="Insert Code Block (Choose Language)"
              aria-label="Insert Code Block and choose language"
              aria-expanded={showCodeLangMenu}
              className={`flex items-center gap-0.5 h-8 px-1.5 rounded-md transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] ${
                disabledFormatting
                  ? 'opacity-35 cursor-not-allowed text-[#5C5C5C] dark:text-[#9A9A9A]'
                  : showCodeLangMenu
                  ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] cursor-pointer'
              }`}
            >
              <FileCode2 className="w-4 h-4" />
              <ChevronDown className="w-3 h-3 opacity-75" />
            </button>

            {showCodeLangMenu && (
              <div
                style={{ left: menuPos.left, top: menuPos.top }}
                className="fixed w-52 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl z-50 overflow-hidden"
              >
                <div className="p-2 border-b border-black/[0.06] dark:border-white/[0.06]">
                  <input
                    autoFocus
                    type="text"
                    value={langFilter}
                    onChange={(e) => setLangFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && filteredLanguages.length > 0) {
                        e.preventDefault();
                        onFormat('codeBlock', filteredLanguages[0].id);
                        setShowCodeLangMenu(false);
                      } else if (e.key === 'Escape') {
                        setShowCodeLangMenu(false);
                      }
                    }}
                    placeholder="Filter language..."
                    aria-label="Filter code language"
                    className="w-full h-7 px-2.5 text-[12px] rounded bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
                  />
                </div>
                <div className="max-h-60 overflow-y-auto py-1">
                  {filteredLanguages.length === 0 ? (
                    <div className="px-3 py-2 text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                      No matching language
                    </div>
                  ) : (
                    filteredLanguages.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onFormat('codeBlock', item.id);
                          setShowCodeLangMenu(false);
                        }}
                        className="w-full flex items-center justify-between px-3 py-1.5 text-left text-[12.5px] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                      >
                        <span>{item.label}</span>
                        <span className="font-mono text-[11px] text-[#767676] dark:text-[#8A8A8A]">
                          {item.id}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
          <ToolbarButton
            label="Insert Table"
            disabled={disabledFormatting}
            onClick={() => onFormat('table')}
          >
            <Table className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Insert Link"
            shortcut="Ctrl+K"
            disabled={disabledFormatting}
            onClick={onOpenLinkEditor}
          >
            <Link2 className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Link to Note ([[...]])"
            disabled={disabledFormatting}
            onClick={onOpenNoteLinkDialog}
          >
            <Network className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Insert Image"
            disabled={disabledFormatting}
            onClick={() => onFormat('image')}
          >
            <ImageIcon className="w-4 h-4" />
          </ToolbarButton>
          <ToolbarButton
            label="Insert Math Equation"
            disabled={disabledFormatting}
            onClick={onOpenMathEditor}
          >
            <Sigma className="w-4 h-4" />
          </ToolbarButton>
          <button
            ref={dateBtnRef}
            type="button"
            data-date-picker-trigger="true"
            disabled={disabledFormatting}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!dateBtnRef.current) return;
              onOpenDatePicker(dateBtnRef.current.getBoundingClientRect());
            }}
            title="Insert Date Picker"
            aria-label="Insert Date Picker"
            aria-expanded={datePickerOpen}
            className={`flex items-center justify-center w-8 h-8 rounded-md transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] ${
              disabledFormatting
                ? 'opacity-35 cursor-not-allowed text-[#5C5C5C] dark:text-[#9A9A9A]'
                : datePickerOpen
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] cursor-pointer'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
          </button>
          <ToolbarButton
            label="Horizontal Divider"
            disabled={disabledFormatting}
            onClick={() => onFormat('hr')}
          >
            <Minus className="w-4 h-4" />
          </ToolbarButton>
        </div>

        {/* Right: View Mode Segmented Switch + Outline + Backlinks + Sync Scroll */}
        <div className="flex items-center gap-1.5 shrink-0">
          {viewMode === 'split' && (
            <ToolbarButton
              label={syncScroll ? 'Scroll Sync On' : 'Scroll Sync Off'}
              active={syncScroll}
              disabled={!activeFile}
              onClick={onToggleSyncScroll}
            >
              {syncScroll ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
            </ToolbarButton>
          )}

          <ToolbarButton
            label={outlineOpen ? 'Hide Document Outline' : 'Show Document Outline'}
            active={outlineOpen}
            disabled={!activeFile}
            onClick={onToggleOutline}
          >
            <ListTree className="w-4 h-4" />
          </ToolbarButton>

          <button
            type="button"
            disabled={!activeFile}
            onClick={onToggleBacklinks}
            title={backlinksOpen ? 'Hide Backlinks panel' : 'Show Backlinks panel'}
            aria-label="Toggle Backlinks panel"
            className={`flex items-center gap-1.5 h-8 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] ${
              !activeFile
                ? 'opacity-35 cursor-not-allowed text-[#5C5C5C] dark:text-[#9A9A9A]'
                : backlinksOpen
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF] cursor-pointer'
                : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.055] dark:hover:bg-white/[0.08] cursor-pointer'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Backlinks</span>
            {activeFile && backlinksCount > 0 && (
              <span className="tabular-nums text-[11px] opacity-80">
                ({backlinksCount})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleMindmap}
            title={mindmapOpen ? 'Return to Editor' : 'Open Backlink Mindmap'}
            aria-label="Open Backlink Mindmap"
            className={`flex items-center gap-1.5 h-8 px-2 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] cursor-pointer ${
              mindmapOpen
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.055] dark:hover:bg-white/[0.08]'
            }`}
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Mindmap</span>
          </button>

          <div
            role="group"
            aria-label="Editor layout mode"
            className="flex items-center p-0.5 rounded-lg bg-[#F0F0F2] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06]"
          >
            {(
              [
                { mode: 'live', label: 'Live', icon: PenLine },
                { mode: 'editor', label: 'Source', icon: Code2 },
                { mode: 'split', label: 'Split', icon: Columns2 },
                { mode: 'preview', label: 'Preview', icon: Eye },
              ] as const
            ).map(({ mode, label, icon: Icon }) => {
              const active = viewMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeViewMode(mode)}
                  className={`flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
