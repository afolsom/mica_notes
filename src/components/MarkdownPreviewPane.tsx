import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { Calendar, Check, Copy } from 'lucide-react';
import { ViewMode, WorkspaceNode } from '../types/notes';
import { parseWikiLinkHref, resolveWikiLinkTarget } from '../utils/backlinksUtils';
import { getLanguageLabel } from '../utils/codeLanguages';
import { DateFormatStyle, parseDateHref, replaceDateAtIndex } from '../utils/dateUtils';
import { slugifyHeading, toggleTaskCheckboxAtIndex } from '../utils/markdownUtils';
import { sanitizeSafeHref } from '../utils/urlUtils';
import { AnchorRectLike, DatePickerPopover } from './DatePickerPopover';

interface MarkdownPreviewPaneProps {
  previewContent: string;
  rawContent: string;
  viewMode: ViewMode;
  workspaceNodes: WorkspaceNode[];
  activeFileParentId: string | null | undefined;
  previewScrollRef: React.RefObject<HTMLDivElement | null>;
  onChangeContent: (nextContent: string) => void;
  onOpenWikiLink: (target: string, heading?: string) => void;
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

export const MarkdownPreviewPane: React.FC<MarkdownPreviewPaneProps> = ({
  previewContent,
  rawContent,
  viewMode,
  workspaceNodes,
  activeFileParentId,
  previewScrollRef,
  onChangeContent,
  onOpenWikiLink,
}) => {
  const [editingDate, setEditingDate] = useState<{
    isoDate: string;
    format: DateFormatStyle;
    index: number;
    anchorRect: AnchorRectLike;
  } | null>(null);

  let renderedCheckboxIdx = 0;

  return (
    <>
    <article className={`md-preview ${viewMode === 'preview' ? 'mx-auto py-2' : ''}`}>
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
                    const updated = toggleTaskCheckboxAtIndex(rawContent, currentIdx);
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
            const dateMeta = parseDateHref(safeHref);
            if (dateMeta) {
              return (
                <a
                  href={safeHref}
                  onClick={(e) => {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setEditingDate({
                      isoDate: dateMeta.isoDate,
                      format: dateMeta.format,
                      index: dateMeta.index,
                      anchorRect: {
                        left: rect.left,
                        right: rect.right,
                        top: rect.top,
                        bottom: rect.bottom,
                      },
                    });
                  }}
                  title="Click to choose a different date"
                  className="md-date"
                >
                  <Calendar className="w-3 h-3 md-date-icon" />
                  <span>{children}</span>
                </a>
              );
            }
            const wikiTarget = parseWikiLinkHref(safeHref);
            if (wikiTarget) {
              const resolved = resolveWikiLinkTarget(
                wikiTarget.target,
                workspaceNodes,
                activeFileParentId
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
                  className={resolved ? 'md-wikilink' : 'md-wikilink md-wikilink-unresolved'}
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

    {editingDate && (
      <DatePickerPopover
        mode="edit"
        initialIsoDate={editingDate.isoDate}
        initialFormat={editingDate.format}
        anchorRect={editingDate.anchorRect}
        onSelectDate={(nextIso, nextFormat) => {
          const updated = replaceDateAtIndex(rawContent, editingDate.index, nextIso, nextFormat);
          setEditingDate(null);
          if (updated !== null) {
            onChangeContent(updated);
          }
        }}
        onClose={() => setEditingDate(null)}
      />
    )}
    </>
  );
};

export default MarkdownPreviewPane;
