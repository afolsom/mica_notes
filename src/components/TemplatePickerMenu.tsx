import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileText, LayoutTemplate, Search, Tag } from 'lucide-react';
import { WorkspaceNode } from '../types/notes';
import { getNoteStem } from '../utils/backlinksUtils';
import {
  getTemplatePreviewSnippet,
  hasTemplateLabel,
  isEssentiallyEmptyNoteBody,
  TemplateApplyMode,
} from '../utils/templateUtils';

interface TemplatePickerMenuProps {
  activeFile: WorkspaceNode;
  templateNotes: WorkspaceNode[];
  onApplyTemplate: (templateNode: WorkspaceNode, mode: TemplateApplyMode) => void;
  onMarkActiveAsTemplate: () => void;
}

export const TemplatePickerMenu: React.FC<TemplatePickerMenuProps> = ({
  activeFile,
  templateNotes,
  onApplyTemplate,
  onMarkActiveAsTemplate,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<TemplateApplyMode>('insert');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [popoverPos, setPopoverPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeIsTemplate = useMemo(
    () => hasTemplateLabel(activeFile.content ?? ''),
    [activeFile.content]
  );

  // Exclude the active note itself so a user doesn't accidentally paste a template into itself
  const availableTemplates = useMemo(
    () => templateNotes.filter((n) => n.id !== activeFile.id),
    [templateNotes, activeFile.id]
  );

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availableTemplates;
    return availableTemplates.filter((item) => {
      const stem = getNoteStem(item.name).toLowerCase();
      const path = item.id.toLowerCase();
      const preview = getTemplatePreviewSnippet(item.content ?? '').toLowerCase();
      return stem.includes(q) || path.includes(q) || preview.includes(q);
    });
  }, [availableTemplates, query]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const handleToggle = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const menuWidth = 320;
      const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
      const top = Math.min(rect.bottom + 6, window.innerHeight - 360);
      setPopoverPos({ left, top });
      setQuery('');
      setHighlightIdx(0);
      setMode(isEssentiallyEmptyNoteBody(activeFile.content ?? '') ? 'replace' : 'insert');
      setOpen(true);
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    } else {
      setOpen(false);
    }
  };

  const handleSelect = (templateNode: WorkspaceNode) => {
    setOpen(false);
    onApplyTemplate(templateNode, mode);
  };

  return (
    <div className="relative flex items-center shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="listbox"
        title="Insert text from a note labeled 'template'"
        className={`flex items-center gap-1.5 h-6 px-2 rounded text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0067C0] dark:focus-visible:outline-[#60CDFF] ${
          open
            ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
            : 'text-[#444444] dark:text-[#CCCCCC] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
        }`}
      >
        <LayoutTemplate className="w-3.5 h-3.5 shrink-0 text-[#0067C0] dark:text-[#60CDFF]" />
        <span>Templates</span>
        {availableTemplates.length > 0 && (
          <span className="text-[11px] tabular-nums text-[#767676] dark:text-[#8E8E8E]">
            ({availableTemplates.length})
          </span>
        )}
        <ChevronDown className="w-3 h-3 opacity-75 shrink-0" />
      </button>

      {open && (
        <div
          ref={popoverRef}
          style={{ left: popoverPos.left, top: popoverPos.top }}
          className="fixed w-80 max-w-[calc(100vw-24px)] rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl z-50 overflow-hidden select-none"
        >
          {/* Header: Search + Insert/Replace Mode */}
          <div className="p-2.5 space-y-2 border-b border-black/[0.06] dark:border-white/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                Use Template
              </span>
              <div
                role="group"
                aria-label="Template insertion mode"
                className="flex items-center p-0.5 rounded-md bg-[#F0F0F2] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() => setMode('insert')}
                  title="Insert template text at the current cursor position"
                  className={`h-5 px-2 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'insert'
                      ? 'bg-white dark:bg-[#343438] text-[#0067C0] dark:text-[#60CDFF] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  Insert
                </button>
                <button
                  type="button"
                  onClick={() => setMode('replace')}
                  title="Replace this note's body with the template text (keeps your note labels)"
                  className={`h-5 px-2 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'replace'
                      ? 'bg-white dark:bg-[#343438] text-[#0067C0] dark:text-[#60CDFF] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  Replace
                </button>
              </div>
            </div>

            {availableTemplates.length > 0 && (
              <div className="flex items-center gap-1.5 h-7 px-2 rounded-md bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.07] dark:border-white/[0.08] focus-within:border-[#0067C0] dark:focus-within:border-[#60CDFF]">
                <Search className="w-3.5 h-3.5 text-[#767676] dark:text-[#8E8E8E] shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' && filteredTemplates.length > 0) {
                      e.preventDefault();
                      setHighlightIdx((prev) => (prev + 1) % filteredTemplates.length);
                    } else if (e.key === 'ArrowUp' && filteredTemplates.length > 0) {
                      e.preventDefault();
                      setHighlightIdx(
                        (prev) => (prev - 1 + filteredTemplates.length) % filteredTemplates.length
                      );
                    } else if (e.key === 'Enter' && filteredTemplates.length > 0) {
                      e.preventDefault();
                      const chosen =
                        filteredTemplates[Math.min(highlightIdx, filteredTemplates.length - 1)];
                      if (chosen) handleSelect(chosen);
                    }
                  }}
                  placeholder="Search templates..."
                  aria-label="Search templates"
                  className="w-full text-[12px] bg-transparent outline-none text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A]"
                />
              </div>
            )}
          </div>

          {/* Template List or Empty State */}
          <div role="listbox" aria-label="Available templates" className="max-h-64 overflow-y-auto py-1">
            {availableTemplates.length === 0 ? (
              <div className="px-3.5 py-5 text-center space-y-2.5">
                <p className="text-[12px] leading-relaxed text-[#5C5C5C] dark:text-[#A4A4A4]">
                  {activeIsTemplate ? (
                    <>
                      You&apos;re currently editing your only template note. Open another note to copy
                      this template into it, or add the{' '}
                      <span className="font-mono text-[#1A1A1A] dark:text-[#EFEFEF]">template</span>{' '}
                      label to more notes.
                    </>
                  ) : (
                    <>
                      No template notes yet. Add the{' '}
                      <span className="font-mono text-[#1A1A1A] dark:text-[#EFEFEF]">template</span>{' '}
                      label to any note to list it here.
                    </>
                  )}
                </p>
                {!activeIsTemplate && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onMarkActiveAsTemplate();
                    }}
                    className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    <span>Label this note as &ldquo;template&rdquo;</span>
                  </button>
                )}
              </div>
            ) : filteredTemplates.length === 0 ? (
              <div className="px-3 py-4 text-center text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                No templates match &ldquo;{query.trim()}&rdquo;
              </div>
            ) : (
              filteredTemplates.map((item, idx) => {
                const isHighlighted = idx === Math.min(highlightIdx, filteredTemplates.length - 1);
                const preview = getTemplatePreviewSnippet(item.content ?? '');
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(item)}
                    className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15'
                        : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <FileText
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isHighlighted
                              ? 'text-[#0067C0] dark:text-[#60CDFF]'
                              : 'text-[#6B6B6B] dark:text-[#9A9A9A]'
                          }`}
                        />
                        <span
                          className={`text-[12.5px] font-medium truncate ${
                            isHighlighted
                              ? 'text-[#0067C0] dark:text-[#60CDFF]'
                              : 'text-[#1A1A1A] dark:text-[#F3F3F3]'
                          }`}
                        >
                          {getNoteStem(item.name)}
                        </span>
                      </span>
                      {item.parentId && (
                        <span className="text-[10.5px] text-[#767676] dark:text-[#8E8E8E] truncate max-w-[110px] shrink-0">
                          {item.parentId}
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate mt-0.5 pl-5">
                      {preview}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {availableTemplates.length > 0 && (
            <div className="px-3 py-1.5 border-t border-black/[0.06] dark:border-white/[0.06] bg-[#FAFAFC] dark:bg-[#252527] text-[11px] text-[#767676] dark:text-[#8E8E8E]">
              {mode === 'replace'
                ? 'Replaces note body · Preserves note labels'
                : 'Copies template text at cursor position'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
