import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { Eraser, Sigma, X } from 'lucide-react';

export interface MathInsertPayload {
  latex: string;
  displayMode: boolean;
}

interface MathEditorDialogProps {
  initialLatex?: string;
  initialDisplayMode?: boolean;
  onInsert: (payload: MathInsertPayload) => void;
  onCancel: () => void;
}

type PaletteCategory = 'structures' | 'greek' | 'operators' | 'templates';

interface PaletteItem {
  label: string;
  previewTex: string;
  // Use `{|}` as cursor landing spot when inserted
  insertSnippet: string;
}

const PALETTE_ITEMS: Record<PaletteCategory, PaletteItem[]> = {
  structures: [
    { label: 'Fraction', previewTex: '\\frac{a}{b}', insertSnippet: '\\frac{|}{}' },
    { label: 'Superscript / Power', previewTex: 'x^{n}', insertSnippet: '^{|}' },
    { label: 'Subscript', previewTex: 'x_{i}', insertSnippet: '_{|}' },
    { label: 'Square Root', previewTex: '\\sqrt{x}', insertSnippet: '\\sqrt{|}' },
    { label: 'Nth Root', previewTex: '\\sqrt[n]{x}', insertSnippet: '\\sqrt[|]{}' },
    { label: 'Summation', previewTex: '\\sum_{i=1}^{n}', insertSnippet: '\\sum_{i=1}^{n} {|}' },
    { label: 'Product', previewTex: '\\prod_{i=1}^{n}', insertSnippet: '\\prod_{i=1}^{n} {|}' },
    { label: 'Integral', previewTex: '\\int_{a}^{b}', insertSnippet: '\\int_{a}^{b} {|} \\, dx' },
    { label: 'Limit', previewTex: '\\lim_{x \\to \\infty}', insertSnippet: '\\lim_{x \\to \\infty} {|}' },
    { label: 'Parentheses', previewTex: '\\left( x \\right)', insertSnippet: '\\left( | \\right)' },
    { label: 'Absolute Value', previewTex: '\\left| x \\right|', insertSnippet: '\\left| | \\right|' },
    {
      label: '2x2 Matrix',
      previewTex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
      insertSnippet: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}|',
    },
    {
      label: 'Piecewise Cases',
      previewTex: '\\begin{cases} a \\\\ b \\end{cases}',
      insertSnippet: '\\begin{cases} | & \\text{if } x \\ge 0 \\\\ 0 & \\text{otherwise} \\end{cases}',
    },
    { label: 'Vector Arrow', previewTex: '\\vec{v}', insertSnippet: '\\vec{|}' },
    { label: 'Hat', previewTex: '\\hat{x}', insertSnippet: '\\hat{|}' },
    { label: 'Overline', previewTex: '\\overline{x}', insertSnippet: '\\overline{|}' },
  ],
  greek: [
    { label: 'alpha', previewTex: '\\alpha', insertSnippet: '\\alpha |' },
    { label: 'beta', previewTex: '\\beta', insertSnippet: '\\beta |' },
    { label: 'gamma', previewTex: '\\gamma', insertSnippet: '\\gamma |' },
    { label: 'delta', previewTex: '\\delta', insertSnippet: '\\delta |' },
    { label: 'epsilon', previewTex: '\\varepsilon', insertSnippet: '\\varepsilon |' },
    { label: 'theta', previewTex: '\\theta', insertSnippet: '\\theta |' },
    { label: 'lambda', previewTex: '\\lambda', insertSnippet: '\\lambda |' },
    { label: 'mu', previewTex: '\\mu', insertSnippet: '\\mu |' },
    { label: 'pi', previewTex: '\\pi', insertSnippet: '\\pi |' },
    { label: 'rho', previewTex: '\\rho', insertSnippet: '\\rho |' },
    { label: 'sigma', previewTex: '\\sigma', insertSnippet: '\\sigma |' },
    { label: 'phi', previewTex: '\\varphi', insertSnippet: '\\varphi |' },
    { label: 'omega', previewTex: '\\omega', insertSnippet: '\\omega |' },
    { label: 'Delta', previewTex: '\\Delta', insertSnippet: '\\Delta |' },
    { label: 'Theta', previewTex: '\\Theta', insertSnippet: '\\Theta |' },
    { label: 'Sigma', previewTex: '\\Sigma', insertSnippet: '\\Sigma |' },
    { label: 'Phi', previewTex: '\\Phi', insertSnippet: '\\Phi |' },
    { label: 'Omega', previewTex: '\\Omega', insertSnippet: '\\Omega |' },
  ],
  operators: [
    { label: 'Plus-Minus', previewTex: '\\pm', insertSnippet: '\\pm |' },
    { label: 'Multiply', previewTex: '\\times', insertSnippet: '\\times |' },
    { label: 'Dot', previewTex: '\\cdot', insertSnippet: '\\cdot |' },
    { label: 'Divide', previewTex: '\\div', insertSnippet: '\\div |' },
    { label: 'Not Equal', previewTex: '\\neq', insertSnippet: '\\neq |' },
    { label: 'Approximately', previewTex: '\\approx', insertSnippet: '\\approx |' },
    { label: 'Equivalent', previewTex: '\\equiv', insertSnippet: '\\equiv |' },
    { label: 'Less or Equal', previewTex: '\\le', insertSnippet: '\\le |' },
    { label: 'Greater or Equal', previewTex: '\\ge', insertSnippet: '\\ge |' },
    { label: 'Infinity', previewTex: '\\infty', insertSnippet: '\\infty |' },
    { label: 'Partial', previewTex: '\\partial', insertSnippet: '\\partial |' },
    { label: 'Nabla', previewTex: '\\nabla', insertSnippet: '\\nabla |' },
    { label: 'For All', previewTex: '\\forall', insertSnippet: '\\forall |' },
    { label: 'Exists', previewTex: '\\exists', insertSnippet: '\\exists |' },
    { label: 'Element Of', previewTex: '\\in', insertSnippet: '\\in |' },
    { label: 'Subset', previewTex: '\\subseteq', insertSnippet: '\\subseteq |' },
    { label: 'Right Arrow', previewTex: '\\to', insertSnippet: '\\to |' },
    { label: 'Implies', previewTex: '\\Rightarrow', insertSnippet: '\\Rightarrow |' },
  ],
  templates: [
    {
      label: 'Quadratic Formula',
      previewTex: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
      insertSnippet: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}|',
    },
    {
      label: 'Gaussian Integral',
      previewTex: '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
      insertSnippet: '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}|',
    },
    {
      label: 'Standard Deviation',
      previewTex: '\\sigma = \\sqrt{\\frac{1}{N}\\sum_{i=1}^{N}(x_i - \\mu)^2}',
      insertSnippet: '\\sigma = \\sqrt{\\frac{1}{N}\\sum_{i=1}^{N}(x_i - \\mu)^2}|',
    },
    {
      label: 'Bayes Theorem',
      previewTex: 'P(A\\mid B) = \\frac{P(B\\mid A)\\,P(A)}{P(B)}',
      insertSnippet: 'P(A\\mid B) = \\frac{P(B\\mid A)\\,P(A)}{P(B)}|',
    },
    {
      label: 'Euler Identity',
      previewTex: 'e^{i\\pi} + 1 = 0',
      insertSnippet: 'e^{i\\pi} + 1 = 0|',
    },
    {
      label: 'Taylor Series',
      previewTex: 'f(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!}(x-a)^n',
      insertSnippet: 'f(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!}(x-a)^n|',
    },
  ],
};

// Safe KaTeX DOM renderer component (avoids raw HTML string injection)
const KatexPreviewBox: React.FC<{
  tex: string;
  displayMode: boolean;
  className?: string;
}> = ({ tex, displayMode, className }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.textContent = '';
    if (!tex.trim()) return;
    try {
      katex.render(tex, el, {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      el.textContent = tex;
    }
  }, [tex, displayMode]);

  return <div ref={containerRef} className={className} />;
};

export const MathEditorDialog: React.FC<MathEditorDialogProps> = ({
  initialLatex = '',
  initialDisplayMode = false,
  onInsert,
  onCancel,
}) => {
  const [latex, setLatex] = useState(initialLatex);
  const [displayMode, setDisplayMode] = useState(initialDisplayMode);
  const [category, setCategory] = useState<PaletteCategory>('structures');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const hasValidExpression = useMemo(() => latex.trim().length > 0, [latex]);

  const insertToken = (snippet: string, replaceAll = false) => {
    const cursorMarker = snippet.indexOf('|');
    const cleanSnippet = snippet.replace('|', '');
    const nextCursorOffset = cursorMarker === -1 ? cleanSnippet.length : cursorMarker;

    if (replaceAll) {
      setLatex(cleanSnippet);
      window.requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.setSelectionRange(nextCursorOffset, nextCursorOffset);
        }
      });
      return;
    }

    const el = inputRef.current;
    const start = el ? el.selectionStart : latex.length;
    const end = el ? el.selectionEnd : latex.length;
    const selectedText = latex.slice(start, end);

    // If text is selected and snippet has an empty `{}` or `|`, wrap selection cleanly
    let finalSnippet = cleanSnippet;
    let finalCursor = start + nextCursorOffset;
    if (selectedText && cursorMarker !== -1) {
      finalSnippet =
        snippet.slice(0, cursorMarker) + selectedText + snippet.slice(cursorMarker + 1);
      finalCursor = start + cursorMarker + selectedText.length;
    }

    const nextVal = latex.slice(0, start) + finalSnippet + latex.slice(end);
    setLatex(nextVal);

    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(finalCursor, finalCursor);
      }
    });
  };

  const handleConfirm = () => {
    if (!hasValidExpression) return;
    onInsert({ latex: latex.trim(), displayMode });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="math-editor-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-black/[0.07] dark:border-white/[0.07] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] flex items-center justify-center shrink-0">
              <Sigma className="w-4 h-4" />
            </div>
            <h2
              id="math-editor-title"
              className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
            >
              Equation Editor
            </h2>
          </div>

          <div className="flex items-center gap-3">
            {/* Inline vs Block Segmented Switch */}
            <div
              role="group"
              aria-label="Equation placement"
              className="flex items-center p-0.5 rounded-lg bg-[#F0F0F2] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06]"
            >
              <button
                type="button"
                onClick={() => setDisplayMode(false)}
                className={`h-7 px-3 rounded-md text-[12px] font-medium transition-all whitespace-nowrap cursor-pointer ${
                  !displayMode
                    ? 'bg-white dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                    : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                }`}
              >
                Inline ($...$)
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode(true)}
                className={`h-7 px-3 rounded-md text-[12px] font-medium transition-all whitespace-nowrap cursor-pointer ${
                  displayMode
                    ? 'bg-white dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                    : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                }`}
              >
                Block ($$...$$)
              </button>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label="Close equation editor"
              className="p-1.5 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {/* Visual Equation Preview Canvas */}
          <div className="min-h-[96px] px-5 py-4 rounded-lg bg-[#F9F9FB] dark:bg-[#212123] border border-black/[0.08] dark:border-white/[0.08] flex items-center justify-center overflow-x-auto">
            {hasValidExpression ? (
              <KatexPreviewBox
                tex={latex}
                displayMode={displayMode}
                className="text-[19px] text-[#1A1A1A] dark:text-[#F3F3F3]"
              />
            ) : (
              <span className="text-[13px] text-[#8A8A8A] dark:text-[#787878]">
                Click visual symbols below or type LaTeX to build your equation
              </span>
            )}
          </div>

          {/* Visual Builder Palette Tabs */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F3F3F5] dark:bg-[#212123] border border-black/[0.06] dark:border-white/[0.06]">
              {(
                [
                  { id: 'structures', label: 'Structures' },
                  { id: 'greek', label: 'Greek Letters' },
                  { id: 'operators', label: 'Operators' },
                  { id: 'templates', label: 'Formulas' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`flex-1 h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    category === tab.id
                      ? 'bg-white dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-[#F3F3F3]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Visual Symbol Grid rendered directly with KaTeX */}
            <div
              className={`grid gap-1.5 ${
                category === 'templates'
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : category === 'structures'
                  ? 'grid-cols-4 sm:grid-cols-8'
                  : 'grid-cols-6 sm:grid-cols-9'
              }`}
            >
              {PALETTE_ITEMS[category].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  title={item.label}
                  onClick={() => insertToken(item.insertSnippet, category === 'templates')}
                  className={`flex items-center justify-center rounded-lg border border-black/[0.07] dark:border-white/[0.08] bg-white dark:bg-[#262628] hover:border-[#0067C0] dark:hover:border-[#60CDFF] hover:bg-[#0067C0]/[0.04] dark:hover:bg-[#60CDFF]/[0.07] transition-colors cursor-pointer ${
                    category === 'templates' ? 'min-h-[54px] px-3 py-2' : 'h-11 px-1.5'
                  }`}
                >
                  <KatexPreviewBox
                    tex={item.previewTex}
                    displayMode={false}
                    className={`text-[#1A1A1A] dark:text-[#F3F3F3] pointer-events-none ${
                      category === 'templates' ? 'text-[13px]' : 'text-[14px]'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Direct LaTeX Expression Editor */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px] text-[#5C5C5C] dark:text-[#A8A8A8]">
              <span>Expression</span>
              {latex && (
                <button
                  type="button"
                  onClick={() => {
                    setLatex('');
                    inputRef.current?.focus();
                  }}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-[#5C5C5C] dark:text-[#B4B4B4] cursor-pointer"
                >
                  <Eraser className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>
            <textarea
              ref={inputRef}
              rows={displayMode ? 3 : 2}
              value={latex}
              onChange={(e) => setLatex(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleConfirm();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancel();
                }
              }}
              placeholder="e.g. \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"
              aria-label="LaTeX expression"
              className="w-full px-3 py-2 rounded-lg font-mono text-[13px] leading-relaxed bg-[#F9F9FB] dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF] resize-none"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07] shrink-0">
          <span className="text-[11.5px] text-[#767676] dark:text-[#8A8A8A] hidden sm:inline">
            Press Ctrl+Enter to insert
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onCancel}
              className="h-8 px-4 rounded-md text-[13px] font-medium text-[#333333] dark:text-[#E2E2E2] bg-white dark:bg-[#333336] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!hasValidExpression}
              onClick={handleConfirm}
              className={`h-8 px-4 rounded-md text-[13px] font-medium transition-colors ${
                hasValidExpression
                  ? 'bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] cursor-pointer'
                  : 'bg-[#0067C0]/40 dark:bg-[#60CDFF]/35 text-white/80 dark:text-[#141414]/60 cursor-not-allowed'
              }`}
            >
              Insert Equation
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
