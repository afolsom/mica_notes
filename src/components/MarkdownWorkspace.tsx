import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  FilePlus2,
  FileText,
  FolderOpen,
  Link2,
} from 'lucide-react';
import { EditorHandle, HeadingItem, ViewMode, WorkspaceNode } from '../types/notes';
import {
  computeBacklinks,
  computeOutgoingWikiLinks,
  computeUnlinkedMentions,
  getNoteStem,
  parseWikiLinkHref,
  preprocessWikiLinksForPreview,
  resolveWikiLinkTarget,
  UnlinkedMentionEntry,
} from '../utils/backlinksUtils';
import { getLanguageLabel } from '../utils/codeLanguages';
import {
  extractHeadings,
  FormatAction,
  slugifyHeading,
  toggleTaskCheckboxAtIndex,
} from '../utils/markdownUtils';
import { stripYamlFrontmatter } from '../utils/frontmatterUtils';
import { sanitizeSafeHref } from '../utils/urlUtils';
import { HybridMarkdownEditor } from './HybridMarkdownEditor';

interface MarkdownWorkspaceProps {
  activeFile: WorkspaceNode | null;
  workspaceNodes: WorkspaceNode[];
  viewMode: ViewMode;
  splitRatio: number;
  onChangeSplitRatio: (ratio: number) => void;
  syncScroll: boolean;
  outlineOpen: boolean;
  backlinksOpen: boolean;
  editorRef: React.RefObject<EditorHandle | null>;
  onChangeContent: (nextContent: string) => void;
  onCursorChange: (pos: number) => void;
  onFormatShortcut: (action: FormatAction) => void;
  onSaveShortcut: () => void;
  onUndoShortcut: () => void;
  onRedoShortcut: () => void;
  onCreateFirstNote: () => void;
  onOpenLocalFolder: () => void;
  onOpenWikiLink: (target: string, heading?: string) => void;
  onJumpToNoteLine: (fileId: string, line: number) => void;
  onLinkUnlinkedMention: (mention: UnlinkedMentionEntry) => void;
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

const CodeBlockWithCopy: React.FC<{
  className?: string;
  children?: React.ReactNode;
}> = ({ className, children }) => {
  const [copied, setCopied] = useState(false);
  const codeText = extractPlainText(children).replace(/\n$/, '');
  const langMatch = /language-([\w+-]+)/.exec(className || '');
  const rawLang = langMatch ? langMatch[1] : '';
  const langLabel = getLanguageLabel(rawLang);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  return (
    <div className="relative group my-4">
      <div className="flex items-center justify-between px-3.5 py-1.5 rounded-t-lg bg-[#EFEFF2] dark:bg-[#1E1E20] border border-b-0 border-black/[0.08] dark:border-white/[0.08] text-[11.5px] text-[#5C5C5C] dark:text-[#9A9A9A]">
        <span className="font-medium">{langLabel}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-[#444444] dark:text-[#CCCCCC] transition-colors cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="!mt-0 !rounded-t-none">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
};

export const MarkdownWorkspace: React.FC<MarkdownWorkspaceProps> = ({
  activeFile,
  workspaceNodes,
  viewMode,
  splitRatio,
  onChangeSplitRatio,
  syncScroll,
  outlineOpen,
  backlinksOpen,
  editorRef,
  onChangeContent,
  onCursorChange,
  onFormatShortcut,
  onSaveShortcut,
  onUndoShortcut,
  onRedoShortcut,
  onCreateFirstNote,
  onOpenLocalFolder,
  onOpenWikiLink,
  onJumpToNoteLine,
  onLinkUnlinkedMention,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const scrollLockRef = useRef<'editor' | 'preview' | null>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);

  const content = activeFile?.content ?? '';
  const previewContent = useMemo(
    () => preprocessWikiLinksForPreview(stripYamlFrontmatter(content)),
    [content]
  );

  const backlinks = useMemo(
    () => (backlinksOpen ? computeBacklinks(activeFile, workspaceNodes) : []),
    [backlinksOpen, activeFile, workspaceNodes]
  );
  const outgoingLinks = useMemo(
    () => (backlinksOpen ? computeOutgoingWikiLinks(activeFile, workspaceNodes) : []),
    [backlinksOpen, activeFile, workspaceNodes]
  );
  const unlinkedMentions = useMemo(
    () => (backlinksOpen ? computeUnlinkedMentions(activeFile, workspaceNodes) : []),
    [backlinksOpen, activeFile, workspaceNodes]
  );

  // Expose unified EditorHandle for raw textarea when in Source or Split mode
  useEffect(() => {
    if (viewMode === 'live') return;
    if (viewMode === 'preview') {
      editorRef.current = null;
      return;
    }
    editorRef.current = {
      focus: () => textareaRef.current?.focus(),
      getSelection: () => {
        const el = textareaRef.current;
        if (!el) return { start: 0, end: 0 };
        return { start: el.selectionStart, end: el.selectionEnd };
      },
      setSelection: (start: number, end: number) => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(start, end);
      },
      scrollToLine: (lineNum: number) => {
        const el = textareaRef.current;
        if (!el) return;
        const lines = el.value.split('\n');
        let charOffset = 0;
        for (let i = 0; i < lineNum - 1 && i < lines.length; i++) {
          charOffset += lines[i].length + 1;
        }
        el.focus();
        el.setSelectionRange(charOffset, charOffset);
        onCursorChange(charOffset);
        el.scrollTop = Math.max(0, (lineNum - 3) * 24);
      },
    };
  }, [viewMode, editorRef, onCursorChange, activeFile?.id]);

  const headings: HeadingItem[] = useMemo(() => extractHeadings(content), [content]);

  // Split pane drag handling
  useEffect(() => {
    if (!draggingSplit) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const raw = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(28, Math.min(72, raw));
      onChangeSplitRatio(clamped);
    };

    const handleMouseUp = () => {
      setDraggingSplit(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [draggingSplit, onChangeSplitRatio]);

  // Synchronized scroll between editor and live preview
  const handleEditorScroll = useCallback(() => {
    if (!syncScroll || viewMode !== 'split') return;
    if (scrollLockRef.current === 'preview') return;
    const editorEl = textareaRef.current;
    const previewEl = previewScrollRef.current;
    if (!editorEl || !previewEl) return;

    const maxEditor = editorEl.scrollHeight - editorEl.clientHeight;
    const maxPreview = previewEl.scrollHeight - previewEl.clientHeight;
    if (maxEditor <= 0 || maxPreview <= 0) return;

    scrollLockRef.current = 'editor';
    const ratio = editorEl.scrollTop / maxEditor;
    previewEl.scrollTop = ratio * maxPreview;
    window.requestAnimationFrame(() => {
      scrollLockRef.current = null;
    });
  }, [syncScroll, viewMode, textareaRef]);

  const handlePreviewScroll = useCallback(() => {
    if (!syncScroll || viewMode !== 'split') return;
    if (scrollLockRef.current === 'editor') return;
    const editorEl = textareaRef.current;
    const previewEl = previewScrollRef.current;
    if (!editorEl || !previewEl) return;

    const maxEditor = editorEl.scrollHeight - editorEl.clientHeight;
    const maxPreview = previewEl.scrollHeight - previewEl.clientHeight;
    if (maxEditor <= 0 || maxPreview <= 0) return;

    scrollLockRef.current = 'preview';
    const ratio = previewEl.scrollTop / maxPreview;
    editorEl.scrollTop = ratio * maxEditor;
    window.requestAnimationFrame(() => {
      scrollLockRef.current = null;
    });
  }, [syncScroll, viewMode, textareaRef]);

  // Smart editor keyboard handling (shortcuts, Tab indentation, list auto-continue)
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      onFormatShortcut('bold');
      return;
    }
    if (mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      onFormatShortcut('italic');
      return;
    }
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      onFormatShortcut('link');
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSaveShortcut();
      return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      onUndoShortcut();
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault();
      onRedoShortcut();
      return;
    }

    // Tab / Shift+Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const value = el.value;

      if (e.shiftKey) {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        if (value.slice(lineStart, lineStart + 2) === '  ') {
          const next = value.slice(0, lineStart) + value.slice(lineStart + 2);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(Math.max(lineStart, start - 2), Math.max(lineStart, end - 2));
            onCursorChange(Math.max(lineStart, start - 2));
          });
        }
      } else {
        const next = value.slice(0, start) + '  ' + value.slice(end);
        onChangeContent(next);
        window.requestAnimationFrame(() => {
          el.setSelectionRange(start + 2, start + 2);
          onCursorChange(start + 2);
        });
      }
      return;
    }

    // Smart Enter continuation for lists & checklists
    if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (start !== end) return;

      const value = el.value;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const currentLine = value.slice(lineStart, start);

      const taskMatch = currentLine.match(/^(\s*)([-*+])\s+\[[ xX]\]\s+(.*)$/);
      const bulletMatch = currentLine.match(/^(\s*)([-*+])\s+(.*)$/);
      const numMatch = currentLine.match(/^(\s*)(\d+)\.\s+(.*)$/);

      if (taskMatch) {
        e.preventDefault();
        if (!taskMatch[3].trim()) {
          // Empty checklist item exits list
          const next = value.slice(0, lineStart) + value.slice(start);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(lineStart, lineStart);
            onCursorChange(lineStart);
          });
        } else {
          const insert = `\n${taskMatch[1]}${taskMatch[2]} [ ] `;
          const next = value.slice(0, start) + insert + value.slice(end);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            const pos = start + insert.length;
            el.setSelectionRange(pos, pos);
            onCursorChange(pos);
          });
        }
        return;
      }

      if (bulletMatch) {
        e.preventDefault();
        if (!bulletMatch[3].trim()) {
          const next = value.slice(0, lineStart) + value.slice(start);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(lineStart, lineStart);
            onCursorChange(lineStart);
          });
        } else {
          const insert = `\n${bulletMatch[1]}${bulletMatch[2]} `;
          const next = value.slice(0, start) + insert + value.slice(end);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            const pos = start + insert.length;
            el.setSelectionRange(pos, pos);
            onCursorChange(pos);
          });
        }
        return;
      }

      if (numMatch) {
        e.preventDefault();
        if (!numMatch[3].trim()) {
          const next = value.slice(0, lineStart) + value.slice(start);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            el.setSelectionRange(lineStart, lineStart);
            onCursorChange(lineStart);
          });
        } else {
          const nextNum = parseInt(numMatch[2], 10) + 1;
          const insert = `\n${numMatch[1]}${nextNum}. `;
          const next = value.slice(0, start) + insert + value.slice(end);
          onChangeContent(next);
          window.requestAnimationFrame(() => {
            const pos = start + insert.length;
            el.setSelectionRange(pos, pos);
            onCursorChange(pos);
          });
        }
      }
    }
  };

  // Jump to heading from Outline drawer
  const jumpToHeading = (heading: HeadingItem) => {
    // Scroll preview if visible
    if (previewScrollRef.current) {
      const target = previewScrollRef.current.querySelector(
        `[data-heading-slug="${slugifyHeading(heading.text)}"]`
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    // Scroll active editor (Live hybrid or Source/Split)
    editorRef.current?.scrollToLine(heading.line);
  };

  if (!activeFile) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-white dark:bg-[#272727] px-6 text-center">
        <div className="max-w-sm space-y-4">
          <h2 className="text-[20px] font-semibold tracking-tight text-[#1A1A1A] dark:text-[#F3F3F3]">
            No note selected
          </h2>
          <p className="text-[14px] leading-relaxed text-[#5C5C5C] dark:text-[#A8A8A8]">
            Select a Markdown file from the Explorer sidebar, create a new note, or open a folder from your computer.
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onCreateFirstNote}
              className="flex items-center gap-2 h-9 px-4 rounded-md text-[13px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>New Note</span>
            </button>
            <button
              type="button"
              onClick={onOpenLocalFolder}
              className="flex items-center gap-2 h-9 px-4 rounded-md text-[13px] font-medium bg-[#F3F3F5] hover:bg-[#E7E7EB] dark:bg-[#323235] dark:hover:bg-[#3C3C40] text-[#1A1A1A] dark:text-[#F3F3F3] border border-black/[0.08] dark:border-white/[0.08] transition-colors cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Open Local Folder</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Track checkbox index sequentially during each render pass of Live Preview
  let renderedCheckboxIdx = 0;

  return (
    <div className="flex flex-1 min-h-0 bg-white dark:bg-[#272727]">
      <div ref={containerRef} className="flex flex-1 min-w-0 min-h-0 relative">
        {/* Hybrid Live Preview Editor (Inline WYSIWYG-Markdown without split screen) */}
        {viewMode === 'live' && (
          <HybridMarkdownEditor
            ref={editorRef}
            docId={activeFile.id}
            value={content}
            workspaceNodes={workspaceNodes}
            activeParentId={activeFile.parentId}
            onOpenWikiLink={onOpenWikiLink}
            onChange={onChangeContent}
            onCursorChange={onCursorChange}
            onFormatShortcut={onFormatShortcut}
            onSaveShortcut={onSaveShortcut}
            onUndoShortcut={onUndoShortcut}
            onRedoShortcut={onRedoShortcut}
          />
        )}

        {/* Markdown Source Editor Pane */}
        {(viewMode === 'editor' || viewMode === 'split') && (
          <div
            style={viewMode === 'split' ? { width: `${splitRatio}%` } : undefined}
            className={`flex flex-col min-h-0 ${viewMode === 'editor' ? 'flex-1' : 'shrink-0'}`}
          >
            <div className="flex items-center justify-between px-6 py-1.5 border-b border-black/[0.045] dark:border-white/[0.045] text-[11.5px] text-[#767676] dark:text-[#8E8E8E] bg-[#FAFAFC] dark:bg-[#242426] shrink-0">
              <span>Markdown Source</span>
              <span>Plain Text</span>
            </div>
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => {
                onChangeContent(e.target.value);
                onCursorChange(e.target.selectionStart);
              }}
              onSelect={(e) => onCursorChange(e.currentTarget.selectionStart)}
              onKeyUp={(e) => onCursorChange(e.currentTarget.selectionStart)}
              onClick={(e) => onCursorChange(e.currentTarget.selectionStart)}
              onScroll={handleEditorScroll}
              onKeyDown={handleEditorKeyDown}
              spellCheck
              placeholder="Start writing in Markdown..."
              aria-label="Markdown editor"
              className={`editor-textarea flex-1 w-full resize-none bg-transparent outline-none text-[14px] leading-[1.7] text-[#1A1A1A] dark:text-[#EFEFEF] placeholder:text-[#9A9A9A] dark:placeholder:text-[#6E6E6E] overflow-y-auto ${
                viewMode === 'editor' ? 'px-10 md:px-20 py-7 max-w-4xl mx-auto' : 'px-6 py-6'
              }`}
            />
          </div>
        )}

        {/* Resizable Split Handle */}
        {viewMode === 'split' && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and preview panes"
            onMouseDown={() => setDraggingSplit(true)}
            onDoubleClick={() => onChangeSplitRatio(50)}
            title="Drag to resize · Double-click to reset"
            className={`w-1.5 -mx-[3px] z-10 cursor-col-resize flex items-center justify-center group shrink-0 transition-colors ${
              draggingSplit ? 'bg-[#0067C0]/25 dark:bg-[#60CDFF]/25' : 'hover:bg-[#0067C0]/15 dark:hover:bg-[#60CDFF]/15'
            }`}
          >
            <div className="w-px h-full bg-black/[0.08] dark:bg-white/[0.08] group-hover:bg-[#0067C0] dark:group-hover:bg-[#60CDFF] transition-colors" />
          </div>
        )}

        {/* Live Rendered Markdown Preview Pane */}
        {(viewMode === 'preview' || viewMode === 'split') && (
          <div
            className="flex flex-col flex-1 min-w-0 min-h-0 bg-[#FCFCFD] dark:bg-[#232325]"
          >
            <div className="flex items-center justify-between px-6 py-1.5 border-b border-black/[0.045] dark:border-white/[0.045] text-[11.5px] text-[#767676] dark:text-[#8E8E8E] bg-[#FAFAFC] dark:bg-[#242426] shrink-0">
              <span>Live Preview</span>
              <span>GitHub Flavored Markdown</span>
            </div>
            <div
              ref={previewScrollRef}
              onScroll={handlePreviewScroll}
              className="flex-1 overflow-y-auto px-7 md:px-10 py-6"
            >
              {previewContent.trim() ? (
                <article
                  className={`md-preview ${viewMode === 'preview' ? 'mx-auto py-2' : ''}`}
                >
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkMath]}
                    rehypePlugins={[rehypeKatex, [rehypeHighlight, { detect: false, ignoreMissing: true }]]}
                    components={{
                      h1: ({ children }) => {
                        const slug = slugifyHeading(String(children ?? ''));
                        return <h1 data-heading-slug={slug}>{children}</h1>;
                      },
                      h2: ({ children }) => {
                        const slug = slugifyHeading(String(children ?? ''));
                        return <h2 data-heading-slug={slug}>{children}</h2>;
                      },
                      h3: ({ children }) => {
                        const slug = slugifyHeading(String(children ?? ''));
                        return <h3 data-heading-slug={slug}>{children}</h3>;
                      },
                      h4: ({ children }) => {
                        const slug = slugifyHeading(String(children ?? ''));
                        return <h4 data-heading-slug={slug}>{children}</h4>;
                      },
                      pre: ({ children }) => {
                        const child = React.Children.only(children) as React.ReactElement<{
                          className?: string;
                          children?: React.ReactNode;
                        }>;
                        if (child && child.props) {
                          return (
                            <CodeBlockWithCopy className={child.props.className}>
                              {child.props.children}
                            </CodeBlockWithCopy>
                          );
                        }
                        return <pre>{children}</pre>;
                      },
                      input: ({ type, checked }) => {
                        if (type === 'checkbox') {
                          const currentIdx = renderedCheckboxIdx++;
                          return (
                            <input
                              type="checkbox"
                              checked={Boolean(checked)}
                              onChange={() => {
                                const updated = toggleTaskCheckboxAtIndex(content, currentIdx);
                                onChangeContent(updated);
                              }}
                              aria-label={`Toggle task item ${currentIdx + 1}`}
                            />
                          );
                        }
                        return <input type={type} defaultChecked={checked} readOnly />;
                      },
                      a: ({ href, children }) => {
                        const safeHref = sanitizeSafeHref(href);
                        if (!safeHref) {
                          return <span className="text-[#767676] dark:text-[#8A8A8A]">{children}</span>;
                        }
                        const wikiTarget = parseWikiLinkHref(safeHref);
                        if (wikiTarget) {
                          const resolved = resolveWikiLinkTarget(
                            wikiTarget.target,
                            workspaceNodes,
                            activeFile?.parentId
                          );
                          return (
                            <a
                              href={safeHref}
                              onClick={(e) => {
                                e.preventDefault();
                                onOpenWikiLink(wikiTarget.target, wikiTarget.heading);
                              }}
                              title={
                                resolved
                                  ? `Open "${resolved.name}"${wikiTarget.heading ? ` › ${wikiTarget.heading}` : ''}`
                                  : `Create & open "${wikiTarget.target}.md"`
                              }
                              className={
                                resolved ? 'md-wikilink' : 'md-wikilink md-wikilink-unresolved'
                              }
                            >
                              {children}
                            </a>
                          );
                        }
                        if (safeHref.startsWith('#')) {
                          return (
                            <a
                              href={safeHref}
                              onClick={(e) => {
                                e.preventDefault();
                                const targetSlug = safeHref.slice(1).toLowerCase();
                                const targetEl = previewScrollRef.current?.querySelector(
                                  `[data-heading-slug="${CSS.escape(targetSlug)}"]`
                                );
                                targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                            >
                              {children}
                            </a>
                          );
                        }
                        const isMailto = safeHref.startsWith('mailto:');
                        return (
                          <a
                            href={safeHref}
                            target={isMailto ? undefined : '_blank'}
                            rel={isMailto ? undefined : 'noopener noreferrer'}
                          >
                            {children}
                          </a>
                        );
                      },
                    }}
                  >
                    {previewContent}
                  </ReactMarkdown>
                </article>
              ) : (
                <div className="h-full flex items-center justify-center text-[13.5px] text-[#8A8A8A] dark:text-[#767676]">
                  Live preview updates as you type.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right Inspector Rail: Document Outline & Backlinks */}
      {(outlineOpen || backlinksOpen) && (
        <aside className="w-64 shrink-0 border-l border-black/[0.07] dark:border-white/[0.07] bg-[#F9F9FB] dark:bg-[#222224] flex flex-col select-none min-h-0">
          {outlineOpen && (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.06] text-[12px] font-medium text-[#5C5C5C] dark:text-[#A8A8A8] shrink-0">
                Outline
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                {headings.length === 0 ? (
                  <p className="px-2 py-4 text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                    Add Markdown headings (#, ##, ###) to build a clickable outline.
                  </p>
                ) : (
                  headings.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => jumpToHeading(h)}
                      style={{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }}
                      className="w-full text-left py-1.5 pr-2 rounded-md text-[12.5px] text-[#3A3A3A] dark:text-[#CFCFCF] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-[#0067C0] dark:hover:text-[#60CDFF] truncate transition-colors cursor-pointer"
                      title={h.text}
                    >
                      {h.text}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {outlineOpen && backlinksOpen && (
            <div className="h-px bg-black/[0.07] dark:bg-white/[0.07] shrink-0" />
          )}

          {backlinksOpen && (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.06] text-[12px] font-medium text-[#5C5C5C] dark:text-[#A8A8A8] shrink-0">
                <span className="flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Backlinks</span>
                </span>
                <span className="text-[11px] tabular-nums text-[#767676] dark:text-[#8A8A8A]">
                  {backlinks.reduce((sum, b) => sum + b.occurrences.length, 0)} linked
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
                {/* Linked Mentions (Notes linking TO the active note) */}
                <section className="space-y-1.5">
                  <div className="flex items-center justify-between px-1 text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                    <span>Linked Mentions</span>
                    <span className="tabular-nums">{backlinks.length}</span>
                  </div>

                  {backlinks.length === 0 ? (
                    <p className="px-1.5 py-2 text-[12px] leading-relaxed text-[#767676] dark:text-[#8A8A8A]">
                      No notes link to <span className="font-medium text-[#444444] dark:text-[#CCCCCC]">[[{getNoteStem(activeFile.name)}]]</span> yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {backlinks.map((entry) => (
                        <div
                          key={entry.sourceFile.id}
                          className="rounded-lg bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToNoteLine(
                                entry.sourceFile.id,
                                entry.occurrences[0]?.line ?? 1
                              )
                            }
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-black/[0.035] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <FileText className="w-3.5 h-3.5 shrink-0 text-[#0067C0] dark:text-[#60CDFF]" />
                              <span className="text-[12.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                                {getNoteStem(entry.sourceFile.name)}
                              </span>
                            </span>
                            <span className="text-[11px] tabular-nums text-[#767676] dark:text-[#8A8A8A] shrink-0">
                              {entry.occurrences.length}
                            </span>
                          </button>
                          <div className="border-t border-black/[0.045] dark:border-white/[0.045] divide-y divide-black/[0.04] dark:divide-white/[0.04]">
                            {entry.occurrences.map((occ, idx) => (
                              <button
                                key={`${entry.sourceFile.id}-${occ.line}-${idx}`}
                                type="button"
                                onClick={() => onJumpToNoteLine(entry.sourceFile.id, occ.line)}
                                className="w-full px-2.5 py-1.5 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                                title={`Open ${entry.sourceFile.name} at line ${occ.line}`}
                              >
                                <div className="text-[10.5px] text-[#767676] dark:text-[#8A8A8A] tabular-nums">
                                  Line {occ.line}
                                  {entry.sourceFile.parentId ? ` · ${entry.sourceFile.parentId}` : ''}
                                </div>
                                <div className="text-[11.5px] text-[#3A3A3A] dark:text-[#CCCCCC] line-clamp-2 break-words mt-0.5">
                                  {occ.snippet}
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Outgoing Links (Links inside the active note) */}
                <section className="space-y-1.5">
                  <div className="flex items-center justify-between px-1 text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                    <span>Outgoing Links</span>
                    <span className="tabular-nums">{outgoingLinks.length}</span>
                  </div>

                  {outgoingLinks.length === 0 ? (
                    <p className="px-1.5 py-1 text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                      Type <span className="font-mono">[[Note]]</span> to link another note.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {outgoingLinks.map((out) => (
                        <button
                          key={`${out.target}-${out.heading ?? ''}`}
                          type="button"
                          onClick={() => onOpenWikiLink(out.target, out.heading)}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] hover:border-[#0067C0]/40 dark:hover:border-[#60CDFF]/40 text-left transition-colors cursor-pointer"
                          title={
                            out.resolvedNode
                              ? `Open "${out.resolvedNode.name}"`
                              : `Create & open "${out.target}.md"`
                          }
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {out.resolvedNode ? (
                              <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-[#0067C0] dark:text-[#60CDFF]" />
                            ) : (
                              <FilePlus2 className="w-3.5 h-3.5 shrink-0 text-[#767676] dark:text-[#8A8A8A]" />
                            )}
                            <span
                              className={`text-[12.5px] truncate ${
                                out.resolvedNode
                                  ? 'font-medium text-[#1A1A1A] dark:text-[#F3F3F3]'
                                  : 'text-[#6B6B6B] dark:text-[#A4A4A4]'
                              }`}
                            >
                              {out.displayLabel}
                            </span>
                          </span>
                          <span className="text-[10.5px] text-[#767676] dark:text-[#8A8A8A] shrink-0">
                            {out.resolvedNode ? `Ln ${out.line}` : 'Create'}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                {/* Unlinked Mentions */}
                {unlinkedMentions.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                      <span>Unlinked Mentions</span>
                      <span className="tabular-nums">{unlinkedMentions.length}</span>
                    </div>
                    <div className="space-y-1.5">
                      {unlinkedMentions.map((mention, idx) => (
                        <div
                          key={`${mention.sourceFile.id}-${mention.from}-${idx}`}
                          className="rounded-lg bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] p-2 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onJumpToNoteLine(mention.sourceFile.id, mention.line)}
                              className="text-[12px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:text-[#0067C0] dark:hover:text-[#60CDFF] truncate cursor-pointer"
                            >
                              {getNoteStem(mention.sourceFile.name)}
                            </button>
                            <button
                              type="button"
                              onClick={() => onLinkUnlinkedMention(mention)}
                              title={`Convert "${mention.matchedText}" to [[${getNoteStem(activeFile.name)}]]`}
                              className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/18 dark:hover:bg-[#60CDFF]/22 shrink-0 cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Link</span>
                            </button>
                          </div>
                          <div className="text-[11.5px] text-[#5C5C5C] dark:text-[#A8A8A8] line-clamp-2 break-words">
                            {mention.snippet}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};
