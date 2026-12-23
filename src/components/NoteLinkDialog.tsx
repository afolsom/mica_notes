import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus2, FileText, Network, Search, X } from 'lucide-react';
import { WorkspaceNode } from '../types/notes';
import { getNoteStem, getRelativeNoteStem } from '../utils/backlinksUtils';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';

export interface NoteLinkInsertPayload {
  target: string;
  alias?: string;
}

interface NoteLinkDialogProps {
  workspaceNodes: WorkspaceNode[];
  activeFileId: string | null;
  initialTarget?: string;
  initialAlias?: string;
  onInsert: (payload: NoteLinkInsertPayload) => void;
  onCancel: () => void;
}

export const NoteLinkDialog: React.FC<NoteLinkDialogProps> = ({
  workspaceNodes,
  activeFileId,
  initialTarget = '',
  initialAlias = '',
  onInsert,
  onCancel,
}) => {
  const [query, setQuery] = useState(initialTarget);
  const [alias, setAlias] = useState(initialAlias);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);

  const fileNodes = useMemo(
    () => workspaceNodes.filter((n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name)),
    [workspaceNodes]
  );

  const stemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of fileNodes) {
      const key = getNoteStem(f.name).toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [fileNodes]);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = fileNodes
      .filter((f) => {
        if (f.id === activeFileId) return false;
        if (!q) return true;
        return (
          getNoteStem(f.name).toLowerCase().includes(q) ||
          getRelativeNoteStem(f.id).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aStem = getNoteStem(a.name).toLowerCase();
        const bStem = getNoteStem(b.name).toLowerCase();
        const aStarts = q ? (aStem.startsWith(q) ? 0 : 1) : 0;
        const bStarts = q ? (bStem.startsWith(q) ? 0 : 1) : 0;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return aStem.localeCompare(bStem, undefined, { numeric: true, sensitivity: 'base' });
      })
      .map((f) => {
        const stem = getNoteStem(f.name);
        const dup = (stemCounts.get(stem.toLowerCase()) ?? 0) > 1;
        return {
          key: f.id,
          label: stem,
          folder: f.parentId ?? null,
          target: dup ? getRelativeNoteStem(f.id) : stem,
          isCreate: false,
        };
      });

    const rawTrimmed = query.trim();
    if (rawTrimmed) {
      const exactExists = fileNodes.some(
        (f) =>
          getNoteStem(f.name).toLowerCase() === rawTrimmed.toLowerCase() ||
          getRelativeNoteStem(f.id).toLowerCase() === rawTrimmed.toLowerCase()
      );
      if (!exactExists) {
        matched.push({
          key: `__create__:${rawTrimmed}`,
          label: rawTrimmed,
          folder: null,
          target: rawTrimmed,
          isCreate: true,
        });
      }
    }

    return matched;
  }, [fileNodes, activeFileId, query, stemCounts]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const submitTarget = (target: string) => {
    const cleanTarget = target.trim();
    if (!cleanTarget) return;
    const cleanAlias = alias.trim();
    onInsert({
      target: cleanTarget,
      alias: cleanAlias && cleanAlias !== cleanTarget ? cleanAlias : undefined,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (options.length > 0) {
      const chosen = options[Math.min(selectedIndex, options.length - 1)];
      if (chosen) {
        submitTarget(chosen.target);
        return;
      }
    }
    if (query.trim()) {
      submitTarget(query.trim());
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-link-dialog-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'ArrowDown' && options.length > 0) {
            e.preventDefault();
            setSelectedIndex((prev) => (prev + 1) % options.length);
          } else if (e.key === 'ArrowUp' && options.length > 0) {
            e.preventDefault();
            setSelectedIndex((prev) => (prev - 1 + options.length) % options.length);
          }
        }}
        className="w-full max-w-md rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-black/[0.07] dark:border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>
            <h2
              id="note-link-dialog-title"
              className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
            >
              Link to Note
            </h2>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close link to note dialog"
            className="p-1.5 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div className="space-y-1.5">
            <label
              htmlFor="note-link-target-input"
              className="block text-[12.5px] font-medium text-[#333333] dark:text-[#DCDCDC]"
            >
              Target Note
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#767676] dark:text-[#8A8A8A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="note-link-target-input"
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notes or type a new note name..."
                className="w-full h-9 pl-8.5 pr-3 rounded-lg text-[13.5px] bg-[#F9F9FB] dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
              />
            </div>
          </div>

          {/* Matching notes list */}
          <div className="rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#FAFAFC] dark:bg-[#232325] max-h-48 overflow-y-auto divide-y divide-black/[0.04] dark:divide-white/[0.04]">
            {options.length === 0 ? (
              <div className="px-3 py-4 text-center text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                Type a note name above to create a [[WikiLink]].
              </div>
            ) : (
              options.map((item, idx) => {
                const isSelected = idx === Math.min(selectedIndex, options.length - 1);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => submitTarget(item.target)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                        : 'text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item.isCreate ? (
                        <FilePlus2 className="w-3.5 h-3.5 shrink-0 opacity-85" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      )}
                      <span className="truncate font-medium">
                        {item.isCreate ? `Link to new note "${item.label}"` : item.label}
                      </span>
                    </div>
                    {item.folder && (
                      <span className="text-[11px] text-[#767676] dark:text-[#8A8A8A] truncate shrink-0 max-w-[130px]">
                        {item.folder}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="note-link-alias-input"
              className="block text-[12.5px] font-medium text-[#333333] dark:text-[#DCDCDC]"
            >
              Display Text <span className="font-normal text-[#767676] dark:text-[#8A8A8A]">(optional)</span>
            </label>
            <input
              id="note-link-alias-input"
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Leave blank to show the note title"
              className="w-full h-9 px-3 rounded-lg text-[13px] bg-[#F9F9FB] dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3.5 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07]">
          <span className="font-mono text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
            {(() => {
              const t =
                options[Math.min(selectedIndex, options.length - 1)]?.target ||
                query.trim() ||
                'Note';
              const a = alias.trim();
              return a && a !== t ? `[[${t}|${a}]]` : `[[${t}]]`;
            })()}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 px-4 rounded-md text-[13px] font-medium text-[#333333] dark:text-[#E2E2E2] bg-white dark:bg-[#333336] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={options.length === 0 && !query.trim()}
              className={`h-8 px-4 rounded-md text-[13px] font-medium transition-colors ${
                options.length > 0 || query.trim()
                  ? 'bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] cursor-pointer'
                  : 'bg-[#0067C0]/40 dark:bg-[#60CDFF]/35 text-white/80 dark:text-[#141414]/60 cursor-not-allowed'
              }`}
            >
              Insert Note Link
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
