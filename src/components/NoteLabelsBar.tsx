import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { WorkspaceNode } from '../types/notes';
import { TemplateApplyMode } from '../utils/templateUtils';
import { TemplatePickerMenu } from './TemplatePickerMenu';

interface NoteLabelsBarProps {
  activeFile: WorkspaceNode;
  labels: string[];
  allWorkspaceLabels: string[];
  activeFilterLabel: string | null;
  templateNotes: WorkspaceNode[];
  onUpdateLabels: (nextLabels: string[]) => void;
  onFilterByLabel: (label: string) => void;
  onApplyTemplate: (templateNode: WorkspaceNode, mode: TemplateApplyMode) => void;
  onMarkActiveAsTemplate: () => void;
  focusRequestTick?: number;
}

export const NoteLabelsBar: React.FC<NoteLabelsBarProps> = ({
  activeFile,
  labels,
  allWorkspaceLabels,
  activeFilterLabel,
  templateNotes,
  onUpdateLabels,
  onFilterByLabel,
  onApplyTemplate,
  onMarkActiveAsTemplate,
  focusRequestTick = 0,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusRequestTick > 0) {
      setIsAdding(true);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [focusRequestTick]);

  useEffect(() => {
    if (!isAdding) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsAdding(false);
        setDraft('');
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [isAdding]);

  const existingSet = useMemo(() => new Set(labels.map((l) => l.toLowerCase())), [labels]);

  const suggestions = useMemo(() => {
    const q = draft.trim().toLowerCase();
    return allWorkspaceLabels
      .filter((l) => !existingSet.has(l.toLowerCase()))
      .filter((l) => (!q ? true : l.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [allWorkspaceLabels, existingSet, draft]);

  const addLabel = (rawValue: string) => {
    const clean = rawValue.trim().replace(/^#+/, '').trim();
    if (!clean) return;
    if (!existingSet.has(clean.toLowerCase())) {
      onUpdateLabels([...labels, clean]);
    }
    setDraft('');
    setHighlightIdx(0);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const removeLabel = (labelToRemove: string) => {
    onUpdateLabels(labels.filter((l) => l.toLowerCase() !== labelToRemove.toLowerCase()));
  };

  const trimmedDraft = draft.trim().replace(/^#+/, '').trim();
  const canCreateNew =
    trimmedDraft.length > 0 &&
    !existingSet.has(trimmedDraft.toLowerCase()) &&
    !suggestions.some((s) => s.toLowerCase() === trimmedDraft.toLowerCase());

  return (
    <div
      ref={containerRef}
      className="flex items-center justify-between gap-2 min-h-9 px-4 py-1.5 bg-[#FAFAFC] dark:bg-[#232325] border-b border-black/[0.06] dark:border-white/[0.06] shrink-0 select-none"
    >
      <div className="flex items-center flex-wrap gap-1.5 min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[12px] text-[#6B6B6B] dark:text-[#9A9A9A] mr-0.5 shrink-0">
          <Tag className="w-3.5 h-3.5" />
          <span>Labels</span>
        </div>

      {labels.map((label) => {
        const isFiltered = activeFilterLabel?.toLowerCase() === label.toLowerCase();
        return (
          <div
            key={label}
            className={`inline-flex items-center h-6 rounded border text-[12px] transition-colors ${
              isFiltered
                ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 border-[#0067C0]/35 dark:border-[#60CDFF]/35 text-[#0067C0] dark:text-[#60CDFF]'
                : 'bg-white dark:bg-[#2B2B2E] border-black/[0.09] dark:border-white/[0.1] text-[#2B2B2B] dark:text-[#E6E6E6]'
            }`}
          >
            <button
              type="button"
              onClick={() => onFilterByLabel(label)}
              title={isFiltered ? `Clear filter "${label}"` : `Filter notes labeled "${label}"`}
              className="px-2 h-full hover:text-[#0067C0] dark:hover:text-[#60CDFF] transition-colors whitespace-nowrap cursor-pointer"
            >
              {label}
            </button>
            <button
              type="button"
              onClick={() => removeLabel(label)}
              title={`Remove label "${label}"`}
              aria-label={`Remove label ${label}`}
              className="pr-1.5 pl-0.5 h-full flex items-center text-[#767676] dark:text-[#969696] hover:text-[#C42B1C] dark:hover:text-[#FF99A4] transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}

      {isAdding ? (
        <div className="relative flex items-center">
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={draft}
            onChange={(e) => {
              const val = e.target.value;
              if (val.includes(',')) {
                const parts = val.split(',');
                const first = parts[0].trim();
                if (first) addLabel(first);
                setDraft(parts.slice(1).join(','));
                return;
              }
              setDraft(val);
              setHighlightIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (trimmedDraft) {
                  if (suggestions.length > 0 && !canCreateNew && highlightIdx < suggestions.length) {
                    addLabel(suggestions[highlightIdx]);
                  } else {
                    addLabel(trimmedDraft);
                  }
                } else if (suggestions[highlightIdx]) {
                  addLabel(suggestions[highlightIdx]);
                }
              } else if (e.key === 'ArrowDown' && suggestions.length > 0) {
                e.preventDefault();
                setHighlightIdx((prev) => (prev + 1) % suggestions.length);
              } else if (e.key === 'ArrowUp' && suggestions.length > 0) {
                e.preventDefault();
                setHighlightIdx((prev) => (prev - 1 + suggestions.length) % suggestions.length);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setIsAdding(false);
                setDraft('');
              } else if (e.key === 'Backspace' && !draft && labels.length > 0) {
                onUpdateLabels(labels.slice(0, -1));
              }
            }}
            placeholder="Type label..."
            aria-label="Add label"
            className="h-6 w-36 px-2 text-[12px] rounded bg-white dark:bg-[#1E1E20] border border-[#0067C0] dark:border-[#60CDFF] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none"
          />

          {(suggestions.length > 0 || canCreateNew) && (
            <div className="absolute left-0 top-7 w-48 py-1 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl z-40 max-h-52 overflow-y-auto">
              {canCreateNew && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addLabel(trimmedDraft)}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-[#0067C0] dark:text-[#60CDFF] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Create "{trimmedDraft}"</span>
                </button>
              )}
              {suggestions.map((item, idx) => (
                <button
                  key={item}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addLabel(item)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer ${
                    idx === highlightIdx && !canCreateNew
                      ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                      : 'text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
                  }`}
                >
                  <Tag className="w-3 h-3 shrink-0 opacity-65" />
                  <span className="truncate">{item}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setIsAdding(true);
            window.requestAnimationFrame(() => inputRef.current?.focus());
          }}
          className="inline-flex items-center gap-1 h-6 px-2 rounded text-[12px] text-[#6B6B6B] dark:text-[#9A9A9A] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          <span>Add label</span>
        </button>
      )}
      </div>

      <TemplatePickerMenu
        activeFile={activeFile}
        templateNotes={templateNotes}
        onApplyTemplate={onApplyTemplate}
        onMarkActiveAsTemplate={onMarkActiveAsTemplate}
      />
    </div>
  );
};
