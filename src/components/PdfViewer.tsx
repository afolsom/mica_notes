import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Highlighter,
  ListTree,
  Loader2,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  MessageSquareText,
  Minus,
  PanelLeft,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { WorkspaceNode } from '../types/notes';
import {
  DEFAULT_PDF_HIGHLIGHT_COLOR,
  PDF_HIGHLIGHT_COLORS,
  PdfAnnotationItem,
  PdfAnnotationMutation,
  PdfDocumentStats,
  PdfHighlightColorPreset,
  PdfOutlineEntry,
  PdfPageDimensions,
} from '../types/pdf';
import {
  applyPdfAnnotationMutations,
  buildQuadsFromSelection,
  createAnnotationNm,
  extractPdfAnnotationsFromBytes,
  extractPdfOutline,
  extractQuotedTextForPageAnnotations,
  formatAnnotationTimestamp,
  formatPdfDate,
  getAnnotationAnchorPercent,
  pdfBoxToViewportPercent,
  pdfjsLib,
  pdfPointToViewportPercent,
  quadPointsToBoxes,
  rgbTupleToHex,
  scanAutoPdfOutline,
} from '../utils/pdfAnnotations';
import { resolvePdfBytes, setPdfBytes } from '../utils/pdfBinaryStore';

interface PdfViewerProps {
  file: WorkspaceNode;
  isElectron?: boolean;
  compact?: boolean;
  diskRevision?: number;
  onPdfBytesChanged?: (fileId: string, bytes: Uint8Array, stats: PdfDocumentStats) => void;
  onStatsChange?: (fileId: string, stats: PdfDocumentStats) => void;
  onNotify?: (title: string, detail?: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface PendingSelectionState {
  pageNumber: number;
  quadPoints: number[];
  rect: [number, number, number, number];
  selectedText: string;
  anchorX: number; // container-relative px inside scroll viewport wrapper
  anchorY: number;
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3.0;
const ZOOM_STEP = 0.15;
const EMPTY_ANNOTATIONS: PdfAnnotationItem[] = [];

// ─────────────────────────────────────────────────────────────────────────────
// Single Lazy-Rendered PDF Page (Canvas + TextLayer + Highlight Overlay)
// ─────────────────────────────────────────────────────────────────────────────
interface PdfPageViewProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  pageDims: PdfPageDimensions;
  scale: number;
  isNearViewport: boolean;
  annotations: PdfAnnotationItem[];
  selectedAnnotId: string | null;
  flashedAnnotId: string | null;
  highlightToolActive: boolean;
  onRegisterEl: (pageNumber: number, el: HTMLDivElement | null) => void;
  onPageDimsResolved: (pageNumber: number, dims: PdfPageDimensions) => void;
  onSelectAnnotation: (annot: PdfAnnotationItem) => void;
  onTextSelectionEnd: (
    pageNumber: number,
    surfaceEl: HTMLDivElement,
    textLayerEl: HTMLDivElement | null,
    viewport: pdfjsLib.PageViewport
  ) => void;
  onStickyNoteClick?: (pageNumber: number, pdfX: number, pdfY: number) => void;
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function dimsFromViewport(vp: pdfjsLib.PageViewport): PdfPageDimensions {
  const vb = vp.viewBox;
  return {
    width: vp.width,
    height: vp.height,
    transform: Array.from(vp.transform),
    rotation: vp.rotation,
    viewBox: vb && vb.length >= 4 ? [vb[0], vb[1], vb[2], vb[3]] : undefined,
  };
}

function areDimsDifferent(a: PdfPageDimensions, b: PdfPageDimensions): boolean {
  if (Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) return true;
  if ((a.rotation ?? 0) !== (b.rotation ?? 0)) return true;
  const ta = a.transform;
  const tb = b.transform;
  if (!ta || !tb || ta.length !== 6 || tb.length !== 6) return ta !== tb;
  for (let i = 0; i < 6; i++) {
    if (Math.abs(ta[i] - tb[i]) > 0.01) return true;
  }
  return false;
}

const PdfPageView: React.FC<PdfPageViewProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    pageDims,
    scale,
    isNearViewport,
    annotations,
    selectedAnnotId,
    flashedAnnotId,
    highlightToolActive,
    onRegisterEl,
    onPageDimsResolved,
    onSelectAnnotation,
    onTextSelectionEnd,
    onStickyNoteClick,
  }) => {
    const pageWrapperRef = useRef<HTMLDivElement | null>(null);
    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const viewportRef = useRef<pdfjsLib.PageViewport | null>(null);
    const [resolvedBaseDims, setResolvedBaseDims] = useState<PdfPageDimensions | null>(null);
    const [renderStatus, setRenderStatus] = useState<'idle' | 'rendering' | 'ready'>('idle');

    // Reset per-page resolved dims when a different PDF document is loaded
    useEffect(() => {
      setResolvedBaseDims(null);
    }, [pdfDoc, pageNumber]);

    const effectiveDims = resolvedBaseDims ?? pageDims;
    const cssWidth = effectiveDims.width * scale;
    const cssHeight = effectiveDims.height * scale;

    useEffect(() => {
      onRegisterEl(pageNumber, pageWrapperRef.current);
      return () => onRegisterEl(pageNumber, null);
    }, [onRegisterEl, pageNumber]);

    useEffect(() => {
      if (!isNearViewport) {
        setRenderStatus('idle');
        if (textLayerRef.current) {
          textLayerRef.current.innerHTML = '';
        }
        const canvas = canvasRef.current;
        if (canvas && (canvas.width !== 0 || canvas.height !== 0)) {
          canvas.width = 0;
          canvas.height = 0;
          canvas.style.width = '';
          canvas.style.height = '';
        }
        return;
      }

      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;
      let textLayerInstance: pdfjsLib.TextLayer | null = null;

      const render = async () => {
        setRenderStatus('rendering');
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const nextBaseDims = dimsFromViewport(baseViewport);
          setResolvedBaseDims((prev) =>
            prev && !areDimsDifferent(prev, nextBaseDims) ? prev : nextBaseDims
          );
          if (areDimsDifferent(pageDims, nextBaseDims)) {
            onPageDimsResolved(pageNumber, nextBaseDims);
          }

          const viewport = page.getViewport({ scale });
          viewportRef.current = viewport;

          const canvas = canvasRef.current;
          if (!canvas) return;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
          canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, viewport.width, viewport.height);

          renderTask = page.render({
            canvasContext: ctx,
            viewport,
            canvas,
          });
          await renderTask.promise;
          if (cancelled) return;

          // Build pixel-aligned selectable text layer
          const textContainer = textLayerRef.current;
          if (textContainer) {
            textContainer.innerHTML = '';
            textContainer.style.setProperty('--total-scale-factor', String(viewport.scale));
            textContainer.style.setProperty('--user-unit', '1');
            textContainer.style.setProperty('--scale-round-x', '0.01px');
            textContainer.style.setProperty('--scale-round-y', '0.01px');
            const textContent = await page.getTextContent();
            if (cancelled) return;

            textLayerInstance = new pdfjsLib.TextLayer({
              textContentSource: textContent,
              container: textContainer,
              viewport,
            });
            await textLayerInstance.render();
          }

          if (!cancelled) {
            setRenderStatus('ready');
          }
        } catch (err) {
          if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
            setRenderStatus('idle');
          }
        }
      };

      void render();

      return () => {
        cancelled = true;
        try {
          renderTask?.cancel();
        } catch {
          // ignore
        }
        try {
          textLayerInstance?.cancel();
        } catch {
          // ignore
        }
      };
    }, [pdfDoc, pageNumber, scale, isNearViewport, onPageDimsResolved]);

    const handleMouseUp = useCallback(() => {
      if (!surfaceRef.current || !viewportRef.current) return;
      // Delay a tick so browser finishes updating Selection range
      requestAnimationFrame(() => {
        if (!surfaceRef.current || !viewportRef.current) return;
        onTextSelectionEnd(
          pageNumber,
          surfaceRef.current,
          textLayerRef.current,
          viewportRef.current
        );
      });
    }, [onTextSelectionEnd, pageNumber]);

    const handlePageClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const surface = surfaceRef.current;
        const viewport = viewportRef.current;
        if (!viewport || !surface) return;
        const rect = surface.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const vx = ((e.clientX - rect.left) * viewport.width) / rect.width;
        const vy = ((e.clientY - rect.top) * viewport.height) / rect.height;
        const [pdfX, pdfY] = viewport.convertToPdfPoint(vx, vy);

        if (e.altKey && onStickyNoteClick) {
          onStickyNoteClick(pageNumber, pdfX, pdfY);
          return;
        }

        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

        // Hit-test non-sticky-note annotations so text layer stays unobstructed for drag-selection
        for (let i = annotations.length - 1; i >= 0; i--) {
          const annot = annotations[i];
          if (annot.subtype === 'Text') continue;
          const boxes = quadPointsToBoxes(annot.quadPoints, annot.rect);
          if (
            boxes.some(
              (box) =>
                pdfX >= box.x1 - 2 &&
                pdfX <= box.x2 + 2 &&
                pdfY >= box.y1 - 2 &&
                pdfY <= box.y2 + 2
            )
          ) {
            e.stopPropagation();
            onSelectAnnotation(annot);
            return;
          }
        }
      },
      [annotations, onSelectAnnotation, onStickyNoteClick, pageNumber]
    );

    return (
      <div
        ref={pageWrapperRef}
        data-pdf-page={pageNumber}
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
        onMouseUp={handleMouseUp}
        onClick={handlePageClick}
        className={`relative mx-auto bg-white shadow-[0_2px_12px_rgba(0,0,0,0.08)] dark:shadow-[0_4px_18px_rgba(0,0,0,0.42)] ring-1 ring-black/[0.08] dark:ring-white/[0.1] select-text shrink-0 ${
          highlightToolActive ? 'cursor-text' : ''
        }`}
      >
        {isNearViewport ? (
          <div ref={surfaceRef} className="relative w-full h-full overflow-hidden isolate">
            <canvas
              ref={canvasRef}
              className="block w-full h-full pointer-events-none select-none"
            />

            {/* Highlight marks layer (intentionally without z-index/isolation so mix-blend-mode multiplies directly onto the PDF canvas) */}
            <div className="absolute inset-0 pointer-events-none">
              {annotations.map((annot) => {
                if (annot.subtype === 'Text') return null;
                const isSelected = selectedAnnotId === annot.id;
                const isFlashed = flashedAnnotId === annot.id;
                const boxes = quadPointsToBoxes(annot.quadPoints, annot.rect);

                return (
                  <React.Fragment key={annot.id}>
                    {boxes.map((box, bIdx) => {
                      const pct = pdfBoxToViewportPercent(box, effectiveDims);
                      const isUnderline =
                        annot.subtype === 'Underline' || annot.subtype === 'Squiggly';
                      const isStrike = annot.subtype === 'StrikeOut';

                      return (
                        <div
                          key={`${annot.id}_${bIdx}`}
                          data-annot-id={bIdx === 0 ? annot.id : undefined}
                          style={{
                            left: `${pct.leftPct}%`,
                            top: `${pct.topPct}%`,
                            width: `${pct.widthPct}%`,
                            height: `${pct.heightPct}%`,
                            backgroundColor:
                              isUnderline || isStrike ? 'transparent' : annot.hexColor,
                            opacity: isUnderline || isStrike ? 1 : isSelected ? 0.56 : 0.42,
                            borderBottom: isUnderline ? `2px solid ${annot.hexColor}` : undefined,
                            mixBlendMode: 'multiply',
                          }}
                          className={`absolute rounded-[2px] transition-opacity ${
                            isSelected ? 'ring-1 ring-[#0067C0]/80' : ''
                          } ${isFlashed ? 'mica-pdf-annot-flash' : ''}`}
                        >
                          {isStrike && (
                            <span
                              className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px]"
                              style={{ backgroundColor: annot.hexColor }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Transparent selectable text layer (z-[2]) */}
            <div ref={textLayerRef} className="mica-pdf-text-layer" />

            {/* Interactive comment badges & sticky notes layer (z-[3], above text layer so always clickable) */}
            <div className="absolute inset-0 pointer-events-none z-[3]">
              {annotations.map((annot) => {
                const isSelected = selectedAnnotId === annot.id;
                const isFlashed = flashedAnnotId === annot.id;

                if (annot.subtype === 'Text') {
                  const cx = (annot.rect[0] + annot.rect[2]) / 2;
                  const cy = (annot.rect[1] + annot.rect[3]) / 2;
                  const pt = pdfPointToViewportPercent(cx, cy, effectiveDims);
                  return (
                    <button
                      key={`pin_${annot.id}`}
                      data-annot-id={annot.id}
                      type="button"
                      title={annot.contents || 'Text comment'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAnnotation(annot);
                      }}
                      style={{
                        left: `${Math.max(1.5, Math.min(98.5, pt.leftPct))}%`,
                        top: `${Math.max(1.5, Math.min(98.5, pt.topPct))}%`,
                        backgroundColor: annot.hexColor,
                      }}
                      className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-md flex items-center justify-center shadow-sm border border-black/20 text-[#1A1A1A] cursor-pointer transition-transform hover:scale-110 ${
                        isSelected ? 'ring-2 ring-[#0067C0] scale-110' : ''
                      } ${isFlashed ? 'mica-pdf-annot-flash' : ''}`}
                    >
                      <StickyNote className="w-3 h-3" />
                    </button>
                  );
                }

                if (annot.contents.trim().length === 0) return null;
                const boxes = quadPointsToBoxes(annot.quadPoints, annot.rect);
                const anchorBox = boxes[0];
                if (!anchorBox) return null;
                const pct = pdfBoxToViewportPercent(anchorBox, effectiveDims);
                const badgeTopPct = pct.topPct + pct.heightPct / 2;
                const badgeLeftPct = Math.min(97.5, pct.leftPct + pct.widthPct + 0.55);

                return (
                  <button
                    key={`badge_${annot.id}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectAnnotation(annot);
                    }}
                    title={annot.contents}
                    style={{
                      top: `${Math.max(1.5, Math.min(98.5, badgeTopPct))}%`,
                      left: `${Math.max(1.5, badgeLeftPct)}%`,
                      backgroundColor: annot.hexColor,
                    }}
                    className={`pointer-events-auto absolute -translate-y-1/2 w-4 h-4 rounded-full flex items-center justify-center border border-black/15 shadow-xs text-[#1A1A1A] cursor-pointer hover:scale-110 transition-transform ${
                      isSelected ? 'ring-2 ring-[#0067C0]' : ''
                    } ${isFlashed ? 'mica-pdf-annot-flash' : ''}`}
                  >
                    <MessageSquare className="w-2.5 h-2.5 fill-current opacity-85" />
                  </button>
                );
              })}
            </div>

            {renderStatus === 'rendering' && (
              <div className="absolute top-2 right-2 pointer-events-none z-10 text-[#8A8A8A]">
                <Loader2 className="w-3.5 h-3.5 animate-spin opacity-60" />
              </div>
            )}
          </div>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[12px] text-[#9A9A9A] tabular-nums select-none">
            Page {pageNumber}
          </div>
        )}
      </div>
    );
  }
);
PdfPageView.displayName = 'PdfPageView';

// ─────────────────────────────────────────────────────────────────────────────
// Lazy Page Thumbnail Component
// ─────────────────────────────────────────────────────────────────────────────
const PdfThumbnailItem: React.FC<{
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  annotationCount: number;
  onJump: (pageNumber: number) => void;
}> = React.memo(({ pdfDoc, pageNumber, isActive, annotationCount, onJump }) => {
  const containerRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: pdfjsLib.RenderTask | null = null;
    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const thumbScale = 128 / base.width;
        const vp = page.getViewport({ scale: thumbScale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        task = page.render({ canvasContext: ctx, viewport: vp, canvas });
        await task.promise;
      } catch {
        // ignore thumbnail errors
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdfDoc, pageNumber, visible]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={() => onJump(pageNumber)}
      className={`w-full flex flex-col items-center gap-1.5 p-2 rounded-lg transition-colors cursor-pointer ${
        isActive
          ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 ring-1 ring-[#0067C0]/40 dark:ring-[#60CDFF]/40'
          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
      }`}
    >
      <div className="relative w-[128px] min-h-[160px] bg-white border border-black/[0.1] shadow-xs overflow-hidden flex items-center justify-center">
        <canvas ref={canvasRef} className="block w-full h-auto" />
        {annotationCount > 0 && (
          <span className="absolute top-1.5 right-1.5 px-1.5 h-4 rounded-full bg-[#F5C74C] text-[#1A1A1A] text-[10px] font-semibold tabular-nums flex items-center justify-center shadow-xs">
            {annotationCount}
          </span>
        )}
      </div>
      <span
        className={`text-[11px] tabular-nums ${
          isActive
            ? 'font-semibold text-[#0067C0] dark:text-[#60CDFF]'
            : 'text-[#6B6B6B] dark:text-[#9A9A9A]'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
});
PdfThumbnailItem.displayName = 'PdfThumbnailItem';

// ─────────────────────────────────────────────────────────────────────────────
// Main PdfViewer Component
// ─────────────────────────────────────────────────────────────────────────────
export const PdfViewer: React.FC<PdfViewerProps> = ({
  file,
  isElectron = false,
  compact = false,
  diskRevision = 0,
  onPdfBytesChanged,
  onStatsChange,
  onNotify,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfBytesRef = useRef<Uint8Array | null>(null);
  const [pageDims, setPageDims] = useState<PdfPageDimensions[]>([]);
  const [numPages, setNumPages] = useState(0);

  // Navigation & zoom
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.1);
  const [fitWidthMode, setFitWidthMode] = useState(true);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const contentWrapperRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const [nearPages, setNearPages] = useState<Set<number>>(() => new Set([1, 2, 3]));
  const programmaticScrollRef = useRef(false);

  // Left & Right sidebars
  const [showLeftRail, setShowLeftRail] = useState(!compact);
  const [leftTab, setLeftTab] = useState<'toc' | 'pages'>('toc');
  const [showRightRail, setShowRightRail] = useState(!compact);
  const [rightTab, setRightTab] = useState<'page' | 'all'>('page');

  // Outline / Table of Contents
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const [outlineIsAuto, setOutlineIsAuto] = useState(false);
  const [scanningOutline, setScanningOutline] = useState(false);
  const [expandedOutlineIds, setExpandedOutlineIds] = useState<Set<string>>(() => new Set());

  // Annotations
  const [annotations, setAnnotations] = useState<PdfAnnotationItem[]>([]);
  const [highlightToolActive, setHighlightToolActive] = useState(false);
  const [activeColor, setActiveColor] = useState<PdfHighlightColorPreset>(DEFAULT_PDF_HIGHLIGHT_COLOR);
  const [selectedAnnotId, setSelectedAnnotId] = useState<string | null>(null);
  const [flashedAnnotId, setFlashedAnnotId] = useState<string | null>(null);
  const [editingAnnotId, setEditingAnnotId] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState('');
  const [annotSearch, setAnnotSearch] = useState('');
  const [onlyWithComments, setOnlyWithComments] = useState(false);
  const [savingAnnot, setSavingAnnot] = useState(false);

  // Floating selection bar
  const [pendingSelection, setPendingSelection] = useState<PendingSelectionState | null>(null);
  const extractedPagesRef = useRef<Set<number>>(new Set());
  const flashTimerRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const focusRefineTimerRef = useRef<number | null>(null);
  const focusRafRef = useRef<number | null>(null);
  const pendingFocusAnnotRef = useRef<PdfAnnotationItem | null>(null);
  const mutationQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  // Latest-value refs prevent unnecessary reloads, listener re-binds, and stale mutation races
  const activeFileIdRef = useRef(file.id);
  activeFileIdRef.current = file.id;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const pendingSelectionRef = useRef(pendingSelection);
  pendingSelectionRef.current = pendingSelection;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const pageDimsRef = useRef(pageDims);
  pageDimsRef.current = pageDims;
  const numPagesRef = useRef(numPages);
  numPagesRef.current = numPages;
  const onStatsChangeRef = useRef(onStatsChange);
  onStatsChangeRef.current = onStatsChange;
  const onPdfBytesChangedRef = useRef(onPdfBytesChanged);
  onPdfBytesChangedRef.current = onPdfBytesChanged;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // Clear pending timers on unmount
  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      if (focusRefineTimerRef.current !== null) {
        window.clearTimeout(focusRefineTimerRef.current);
        focusRefineTimerRef.current = null;
      }
      if (focusRafRef.current !== null) {
        cancelAnimationFrame(focusRafRef.current);
        focusRafRef.current = null;
      }
    };
  }, []);

  // Keep compact split-screen panes uncluttered by defaulting drawers closed when switching into compact
  useEffect(() => {
    if (compact) {
      setShowLeftRail(false);
      setShowRightRail(false);
    }
  }, [compact]);

  const registerPageEl = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElsRef.current.set(pageNumber, el);
    } else {
      pageElsRef.current.delete(pageNumber);
    }
  }, []);

  const handlePageDimsResolved = useCallback((pageNumber: number, dims: PdfPageDimensions) => {
    setPageDims((prev) => {
      const idx = pageNumber - 1;
      if (idx < 0 || idx >= prev.length) return prev;
      if (!areDimsDifferent(prev[idx], dims)) return prev;
      const next = [...prev];
      next[idx] = dims;
      return next;
    });
  }, []);

  // Load PDF binary + pdfjs proxy + embedded Folio annotations + outline
  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    const scanSignal = { cancelled: false };

    setLoading(true);
    setLoadError(null);
    setPdfDoc(null);
    setAnnotations([]);
    setOutline([]);
    setPageDims([]);
    setNumPages(0);
    setCurrentPage(1);
    setPageInput('1');
    setSelectedAnnotId(null);
    setEditingAnnotId(null);
    setPendingSelection(null);
    extractedPagesRef.current.clear();

    const loadAll = async () => {
      try {
        const bytes = await resolvePdfBytes(file.id, {
          binaryUrl: file.binaryUrl,
          isElectron,
        });
        if (cancelled) return;
        if (!bytes || bytes.byteLength === 0) {
          setLoadError(
            'Could not locate PDF file data. If this PDF was opened from a local folder, try reopening the folder.'
          );
          setLoading(false);
          return;
        }

        pdfBytesRef.current = bytes;

        // Open pdf.js using a sliced copy so worker transfer never detaches pdfBytesRef.current
        loadingTask = pdfjsLib.getDocument({
          data: bytes.slice(),
          useSystemFonts: true,
        });
        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }

        const total = loadedDoc.numPages;
        // Fetch page 1 dimensions immediately, and quickly fill the rest (assume uniform if > 40 pages to stay instant, refine in background)
        const p1 = await loadedDoc.getPage(1);
        const vp1 = p1.getViewport({ scale: 1 });
        const p1Dims = dimsFromViewport(vp1);
        const initialDims: PdfPageDimensions[] = Array.from({ length: total }, () => p1Dims);

        // Read embedded PDF/Folio annotations losslessly with pdf-lib
        const parsedAnnots = await extractPdfAnnotationsFromBytes(bytes);
        if (cancelled) return;

        setPdfDoc(loadedDoc);
        setNumPages(total);
        setPageDims(initialDims);
        setAnnotations(parsedAnnots);
        setNearPages(new Set([1, 2, 3].filter((p) => p <= total)));
        setLoading(false);

        const stats: PdfDocumentStats = {
          pageCount: total,
          annotationCount: parsedAnnots.length,
          commentCount: parsedAnnots.filter((a) => a.contents.trim().length > 0).length,
        };
        onStatsChangeRef.current?.(file.id, stats);

        // Extract quoted text for all pages that have annotations right away
        const annotPages = Array.from(new Set(parsedAnnots.map((a) => a.pageNumber)));
        for (const pg of annotPages) {
          if (cancelled) return;
          extractedPagesRef.current.add(pg);
          const quotedMap = await extractQuotedTextForPageAnnotations(loadedDoc, pg, parsedAnnots);
          if (cancelled) return;
          if (Object.keys(quotedMap).length > 0) {
            setAnnotations((prev) =>
              prev.map((a) => (quotedMap[a.nm] ? { ...a, selectedText: quotedMap[a.nm] } : a))
            );
          }
        }

        // Load embedded PDF outline, or run smart fallback scanner if none exists
        const embeddedOutline = await extractPdfOutline(loadedDoc);
        if (cancelled) return;
        if (embeddedOutline.length > 0) {
          setOutline(embeddedOutline);
          setOutlineIsAuto(false);
          setExpandedOutlineIds(new Set(embeddedOutline.slice(0, 4).map((e) => e.id)));
        } else {
          setScanningOutline(true);
          const autoEntries = await scanAutoPdfOutline(loadedDoc, scanSignal);
          if (cancelled || scanSignal.cancelled) return;
          setOutline(autoEntries);
          setOutlineIsAuto(true);
          setExpandedOutlineIds(new Set(autoEntries.slice(0, 2).map((e) => e.id)));
          setScanningOutline(false);
        }

        // Refine exact page dimensions/rotations/transforms in background for smaller multi-size PDFs
        // (larger PDFs also refine each page lazily when rendered in PdfPageView)
        if (total > 1 && total <= 60) {
          const updatedDims = [...initialDims];
          let changed = false;
          for (let i = 2; i <= total; i++) {
            if (cancelled) return;
            const pg = await loadedDoc.getPage(i);
            const vpDims = dimsFromViewport(pg.getViewport({ scale: 1 }));
            if (areDimsDifferent(vpDims, p1Dims)) {
              updatedDims[i - 1] = vpDims;
              changed = true;
            }
          }
          if (changed && !cancelled) setPageDims(updatedDims);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to open this PDF document.'
          );
          setLoading(false);
        }
      }
    };

    void loadAll();

    return () => {
      cancelled = true;
      scanSignal.cancelled = true;
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      programmaticScrollRef.current = false;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [file.id, file.binaryUrl, isElectron, diskRevision]);

  // Fit-width auto scaling when container resizes or sidebars toggle
  const computeFitWidthScale = useCallback(() => {
    const container = scrollContainerRef.current;
    const baseW = pageDims[0]?.width ?? 612;
    if (!container || baseW <= 0) return 1;
    const avail = Math.max(260, container.clientWidth - (compact ? 24 : 56));
    return Math.max(ZOOM_MIN, Math.min(2.2, Math.round((avail / baseW) * 100) / 100));
  }, [pageDims, compact]);

  useEffect(() => {
    if (!fitWidthMode || pageDims.length === 0) return;
    let rafId: number | null = null;
    const applyFitScale = () => {
      rafId = null;
      const next = computeFitWidthScale();
      setScale((prev) => (Math.abs(prev - next) >= 0.015 ? next : prev));
    };
    const scheduleUpdate = () => {
      if (rafId === null) {
        rafId = requestAnimationFrame(applyFitScale);
      }
    };
    applyFitScale();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(scheduleUpdate);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [fitWidthMode, pageDims, computeFitWidthScale, showLeftRail, showRightRail]);

  // Track visible page numbers & lazy-render window on scroll
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages === 0) return;

    let rafId: number | null = null;
    const updateVisiblePages = () => {
      rafId = null;
      const cRect = container.getBoundingClientRect();
      const viewTop = cRect.top;
      const viewBottom = cRect.bottom;
      const viewMid = (viewTop + viewBottom) / 2;

      let bestPage = currentPageRef.current;
      let bestDist = Infinity;
      const nextNear = new Set<number>();

      for (const [pgNum, el] of pageElsRef.current.entries()) {
        const r = el.getBoundingClientRect();
        // Keep generous +/- 1.5 viewport buffer rendered
        if (r.bottom >= viewTop - 900 && r.top <= viewBottom + 900) {
          nextNear.add(pgNum);
        }
        const mid = (r.top + r.bottom) / 2;
        const dist = Math.abs(mid - viewMid);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = pgNum;
        }
      }

      if (nextNear.size > 0) {
        setNearPages((prev) => {
          if (prev.size === nextNear.size && [...prev].every((p) => nextNear.has(p))) {
            return prev;
          }
          return nextNear;
        });
      }

      if (!programmaticScrollRef.current && bestPage !== currentPageRef.current) {
        currentPageRef.current = bestPage;
        setCurrentPage(bestPage);
        setPageInput(String(bestPage));
      }
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = requestAnimationFrame(updateVisiblePages);
      }
      // Clear pending selection floating bar while actively scrolling
      if (pendingSelectionRef.current) {
        pendingSelectionRef.current = null;
        setPendingSelection(null);
      }
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    updateVisiblePages();
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [numPages]);

  // Compute exact scroll offsets inside scrollContainerRef targeting either the rendered
  // [data-annot-id] DOM element or its transformed viewport percentage on the page.
  const scrollToPageTarget = useCallback(
    (
      targetPage: number,
      focusAnnot?: PdfAnnotationItem,
      behavior: ScrollBehavior = 'smooth'
    ): boolean => {
      const container = scrollContainerRef.current;
      const pageEl = pageElsRef.current.get(targetPage);
      if (!container || !pageEl) return false;

      const cRect = container.getBoundingClientRect();
      if (!focusAnnot) {
        const pRect = pageEl.getBoundingClientRect();
        const top = Math.max(0, container.scrollTop + (pRect.top - cRect.top) - 16);
        container.scrollTo({ top, behavior });
        return true;
      }

      const annotEl = pageEl.querySelector(
        `[data-annot-id="${escapeAttrValue(focusAnnot.id)}"]`
      ) as HTMLElement | null;

      let targetCenterY: number;
      let targetCenterX: number;
      let targetLeft: number;
      let targetRight: number;

      if (annotEl) {
        const aRect = annotEl.getBoundingClientRect();
        targetCenterY = container.scrollTop + (aRect.top - cRect.top) + aRect.height / 2;
        targetCenterX = container.scrollLeft + (aRect.left - cRect.left) + aRect.width / 2;
        targetLeft = container.scrollLeft + (aRect.left - cRect.left);
        targetRight = targetLeft + aRect.width;
      } else {
        const pRect = pageEl.getBoundingClientRect();
        const dims = pageDimsRef.current[targetPage - 1];
        const pct = dims
          ? getAnnotationAnchorPercent(focusAnnot, dims)
          : { leftPct: 50, topPct: 0, widthPct: 0, heightPct: 0 };
        const relTop = (pct.topPct / 100) * pRect.height;
        const relH = (pct.heightPct / 100) * pRect.height;
        const relLeft = (pct.leftPct / 100) * pRect.width;
        const relW = (pct.widthPct / 100) * pRect.width;

        targetCenterY = container.scrollTop + (pRect.top - cRect.top) + relTop + relH / 2;
        targetLeft = container.scrollLeft + (pRect.left - cRect.left) + relLeft;
        targetRight = targetLeft + relW;
        targetCenterX = targetLeft + relW / 2;
      }

      const desiredTop = Math.max(0, targetCenterY - container.clientHeight * 0.32);
      const maxLeft = Math.max(0, container.scrollWidth - container.clientWidth);
      let desiredLeft = container.scrollLeft;

      if (maxLeft > 1) {
        const padX = Math.min(48, container.clientWidth * 0.12);
        const visibleLeft = container.scrollLeft + padX;
        const visibleRight = container.scrollLeft + container.clientWidth - padX;
        if (targetLeft < visibleLeft || targetRight > visibleRight) {
          desiredLeft = Math.max(0, Math.min(maxLeft, targetCenterX - container.clientWidth / 2));
        }
      } else {
        desiredLeft = 0;
      }

      container.scrollTo({ top: desiredTop, left: desiredLeft, behavior });
      return Boolean(annotEl);
    },
    []
  );

  // Jump smoothly to any 1-based page and optionally scroll directly to and pulse a specific annotation
  const jumpToPage = useCallback(
    (targetPage: number, focusAnnot?: PdfAnnotationItem) => {
      const clamped = Math.max(1, Math.min(numPages || 1, Math.round(targetPage)));
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      setNearPages((prev) => {
        const next = new Set(prev);
        for (
          let p = Math.max(1, clamped - 2);
          p <= Math.min(numPages || clamped, clamped + 2);
          p++
        ) {
          next.add(p);
        }
        return next;
      });

      if (focusRafRef.current !== null) {
        cancelAnimationFrame(focusRafRef.current);
        focusRafRef.current = null;
      }
      if (focusRefineTimerRef.current !== null) {
        window.clearTimeout(focusRefineTimerRef.current);
        focusRefineTimerRef.current = null;
      }

      programmaticScrollRef.current = true;
      const hitDom = scrollToPageTarget(clamped, focusAnnot, 'smooth');

      if (focusAnnot) {
        pendingFocusAnnotRef.current = focusAnnot;
        setSelectedAnnotId(focusAnnot.id);
        setFlashedAnnotId(focusAnnot.id);
        if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = window.setTimeout(() => {
          flashTimerRef.current = null;
          setFlashedAnnotId(null);
        }, 2000);

        // If the page overlay wasn't mounted yet when scrolling started, refine directly onto
        // [data-annot-id] once React renders the page overlay so we always land squarely on the text.
        if (!hitDom) {
          let attempts = 0;
          const tryRefine = () => {
            attempts += 1;
            const found = scrollToPageTarget(clamped, focusAnnot, 'auto');
            if (!found && attempts < 14) {
              focusRefineTimerRef.current = window.setTimeout(tryRefine, 60);
            } else {
              focusRefineTimerRef.current = null;
              pendingFocusAnnotRef.current = null;
            }
          };
          focusRefineTimerRef.current = window.setTimeout(tryRefine, 80);
        } else {
          // One gentle post-smooth check keeps alignment exact if the container resized mid-scroll
          focusRefineTimerRef.current = window.setTimeout(() => {
            focusRefineTimerRef.current = null;
            scrollToPageTarget(clamped, focusAnnot, 'auto');
            pendingFocusAnnotRef.current = null;
          }, 380);
        }
      } else {
        pendingFocusAnnotRef.current = null;
      }

      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null;
        programmaticScrollRef.current = false;
      }, 650);
    },
    [numPages, scrollToPageTarget]
  );

  // When a newly created highlight/comment opens the right rail (triggering fit-width rescale),
  // keep the viewport anchored right on that highlighted passage instead of drifting away.
  useEffect(() => {
    const annot = pendingFocusAnnotRef.current;
    if (!annot) return;
    if (focusRafRef.current !== null) cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = requestAnimationFrame(() => {
      focusRafRef.current = null;
      scrollToPageTarget(annot.pageNumber, annot, 'auto');
    });
  }, [scale, showRightRail, scrollToPageTarget]);

  // Serialize annotation mutations to prevent lost/overwritten edits on rapid interactions
  const persistMutations = useCallback(
    (
      mutations: PdfAnnotationMutation[],
      computeNext: (current: PdfAnnotationItem[]) => PdfAnnotationItem[]
    ): Promise<boolean> => {
      const targetFileId = activeFileIdRef.current;

      const run = async (): Promise<boolean> => {
        if (activeFileIdRef.current !== targetFileId || !pdfBytesRef.current) {
          return false;
        }
        setSavingAnnot(true);
        try {
          const updatedBytes = await applyPdfAnnotationMutations(pdfBytesRef.current, mutations);
          if (activeFileIdRef.current !== targetFileId) return false;

          pdfBytesRef.current = updatedBytes;
          await setPdfBytes(targetFileId, updatedBytes);
          const nextAnnotations = computeNext(annotationsRef.current);
          annotationsRef.current = nextAnnotations;

          if (activeFileIdRef.current === targetFileId) {
            setAnnotations(nextAnnotations);
          }

          const stats: PdfDocumentStats = {
            pageCount: numPagesRef.current,
            annotationCount: nextAnnotations.length,
            commentCount: nextAnnotations.filter((a) => a.contents.trim().length > 0).length,
          };
          onStatsChangeRef.current?.(targetFileId, stats);
          onPdfBytesChangedRef.current?.(targetFileId, updatedBytes, stats);
          return true;
        } catch (err) {
          if (activeFileIdRef.current === targetFileId) {
            onNotifyRef.current?.(
              'Could not save PDF annotation',
              err instanceof Error ? err.message : undefined,
              'error'
            );
          }
          return false;
        } finally {
          if (activeFileIdRef.current === targetFileId) {
            setSavingAnnot(false);
          }
        }
      };

      const nextTask = mutationQueueRef.current.then(run, run);
      mutationQueueRef.current = nextTask.catch(() => false);
      return nextTask;
    },
    []
  );

  // Capture text selection inside a page's TextLayer
  const handleTextSelectionEnd = useCallback(
    (
      pageNumber: number,
      surfaceEl: HTMLDivElement,
      textLayerEl: HTMLDivElement | null,
      viewport: pdfjsLib.PageViewport
    ) => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setPendingSelection(null);
        return;
      }
      const result = buildQuadsFromSelection(sel, surfaceEl, viewport, textLayerEl);
      if (!result || result.quadPoints.length === 0) {
        setPendingSelection(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const selRect = range.getBoundingClientRect();
      const wrapRect = contentWrapperRef.current?.getBoundingClientRect();
      const anchorX = wrapRect ? selRect.left + selRect.width / 2 - wrapRect.left : 200;
      const anchorY = wrapRect ? selRect.top - wrapRect.top : 40;

      setPendingSelection({
        pageNumber,
        quadPoints: result.quadPoints,
        rect: result.rect,
        selectedText: result.selectedText,
        anchorX,
        anchorY,
      });
    },
    []
  );

  // Create highlight (optionally opening comment editor immediately)
  const createHighlightFromSelection = useCallback(
    async (color: PdfHighlightColorPreset, openComment: boolean) => {
      if (!pendingSelection) return;
      const nm = createAnnotationNm();
      const modifiedRaw = formatPdfDate();
      const newAnnot: PdfAnnotationItem = {
        id: nm,
        nm,
        pageNumber: pendingSelection.pageNumber,
        subtype: 'Highlight',
        quadPoints: pendingSelection.quadPoints,
        rect: pendingSelection.rect,
        colorRgb: color.rgb,
        hexColor: color.hex,
        contents: '',
        author: 'Mica Notes',
        modifiedRaw,
        modifiedAt: Date.now(),
        selectedText: pendingSelection.selectedText,
      };

      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      setActiveColor(color);

      const ok = await persistMutations(
        [
          {
            type: 'add',
            annotation: {
              id: newAnnot.id,
              nm: newAnnot.nm,
              pageNumber: newAnnot.pageNumber,
              subtype: newAnnot.subtype,
              quadPoints: newAnnot.quadPoints,
              rect: newAnnot.rect,
              colorRgb: newAnnot.colorRgb,
              hexColor: newAnnot.hexColor,
              contents: newAnnot.contents,
              author: newAnnot.author,
              modifiedRaw: newAnnot.modifiedRaw,
              modifiedAt: newAnnot.modifiedAt,
            },
          },
        ],
        (current) => [...current, newAnnot]
      );

      if (ok) {
        pendingFocusAnnotRef.current = newAnnot;
        setSelectedAnnotId(newAnnot.id);
        setShowRightRail(true);
        setRightTab('page');
        if (openComment) {
          setEditingAnnotId(newAnnot.id);
          setDraftComment('');
        }
        window.setTimeout(() => {
          pendingFocusAnnotRef.current = null;
        }, 500);
      }
    },
    [pendingSelection, persistMutations]
  );

  // Alt-click creates a sticky note (/Text) comment at exact cursor location
  const handleCreateStickyNote = useCallback(
    async (pageNumber: number, pdfX: number, pdfY: number) => {
      const nm = createAnnotationNm();
      const modifiedRaw = formatPdfDate();
      const newAnnot: PdfAnnotationItem = {
        id: nm,
        nm,
        pageNumber,
        subtype: 'Text',
        quadPoints: [],
        rect: [pdfX - 8, pdfY - 8, pdfX + 8, pdfY + 8],
        colorRgb: activeColor.rgb,
        hexColor: activeColor.hex,
        contents: '',
        author: 'Mica Notes',
        modifiedRaw,
        modifiedAt: Date.now(),
        selectedText: '',
      };

      const ok = await persistMutations(
        [
          {
            type: 'add',
            annotation: {
              id: newAnnot.id,
              nm: newAnnot.nm,
              pageNumber: newAnnot.pageNumber,
              subtype: newAnnot.subtype,
              quadPoints: newAnnot.quadPoints,
              rect: newAnnot.rect,
              colorRgb: newAnnot.colorRgb,
              hexColor: newAnnot.hexColor,
              contents: '',
              author: newAnnot.author,
              modifiedRaw,
              modifiedAt: newAnnot.modifiedAt,
            },
          },
        ],
        (current) => [...current, newAnnot]
      );

      if (ok) {
        pendingFocusAnnotRef.current = newAnnot;
        setSelectedAnnotId(newAnnot.id);
        setShowRightRail(true);
        setRightTab('page');
        setEditingAnnotId(newAnnot.id);
        setDraftComment('');
        window.setTimeout(() => {
          pendingFocusAnnotRef.current = null;
        }, 500);
      }
    },
    [activeColor, persistMutations]
  );

  const handleSelectAnnotationFromPage = useCallback((annot: PdfAnnotationItem) => {
    setSelectedAnnotId(annot.id);
    setShowRightRail(true);
    setRightTab('page');
    setEditingAnnotId(annot.id);
    setDraftComment(annot.contents);
  }, []);

  const handleSaveComment = useCallback(
    async (annot: PdfAnnotationItem, newText: string) => {
      const trimmed = newText.trim();
      const modifiedRaw = formatPdfDate();
      const modifiedAt = Date.now();
      const ok = await persistMutations(
        [
          {
            type: 'update',
            nm: annot.nm,
            pageNumber: annot.pageNumber,
            contents: trimmed,
            modifiedRaw,
          },
        ],
        (current) =>
          current.map((a) =>
            a.id === annot.id ? { ...a, contents: trimmed, modifiedRaw, modifiedAt } : a
          )
      );
      if (ok) {
        setEditingAnnotId(null);
      }
    },
    [persistMutations]
  );

  const handleChangeAnnotColor = useCallback(
    async (annot: PdfAnnotationItem, color: PdfHighlightColorPreset) => {
      const modifiedRaw = formatPdfDate();
      const modifiedAt = Date.now();
      const hexColor = rgbTupleToHex(color.rgb);
      await persistMutations(
        [
          {
            type: 'update',
            nm: annot.nm,
            pageNumber: annot.pageNumber,
            colorRgb: color.rgb,
            modifiedRaw,
          },
        ],
        (current) =>
          current.map((a) =>
            a.id === annot.id
              ? { ...a, colorRgb: color.rgb, hexColor, modifiedRaw, modifiedAt }
              : a
          )
      );
    },
    [persistMutations]
  );

  const handleDeleteAnnotation = useCallback(
    async (annot: PdfAnnotationItem) => {
      const ok = await persistMutations(
        [{ type: 'delete', nm: annot.nm, pageNumber: annot.pageNumber }],
        (current) => current.filter((a) => a.id !== annot.id)
      );
      if (ok) {
        setSelectedAnnotId((prev) => (prev === annot.id ? null : prev));
        setEditingAnnotId((prev) => (prev === annot.id ? null : prev));
      }
    },
    [persistMutations]
  );

  const handleCopyQuote = useCallback((text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => undefined);
    onNotifyRef.current?.('Copied highlighted text', undefined, 'info');
  }, []);

  // Derived annotation collections (sorted in visual reading order using page viewport transforms)
  const compareAnnotsInPage = useCallback(
    (a: PdfAnnotationItem, b: PdfAnnotationItem): number => {
      const dims = pageDims[a.pageNumber - 1];
      if (!dims) {
        return b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0];
      }
      const pa = getAnnotationAnchorPercent(a, dims);
      const pb = getAnnotationAnchorPercent(b, dims);
      if (Math.abs(pa.topPct - pb.topPct) > 0.35) {
        return pa.topPct - pb.topPct;
      }
      return pa.leftPct - pb.leftPct;
    },
    [pageDims]
  );

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfAnnotationItem[]>();
    for (const a of annotations) {
      const list = map.get(a.pageNumber) ?? [];
      list.push(a);
      map.set(a.pageNumber, list);
    }
    for (const list of map.values()) {
      list.sort(compareAnnotsInPage);
    }
    return map;
  }, [annotations, compareAnnotsInPage]);

  const activePageAnnotations = useMemo(
    () => annotationsByPage.get(currentPage) ?? EMPTY_ANNOTATIONS,
    [annotationsByPage, currentPage]
  );

  const selectedAnnotPage = useMemo(() => {
    if (!selectedAnnotId) return null;
    return annotations.find((a) => a.id === selectedAnnotId)?.pageNumber ?? null;
  }, [annotations, selectedAnnotId]);

  const flashedAnnotPage = useMemo(() => {
    if (!flashedAnnotId) return null;
    return annotations.find((a) => a.id === flashedAnnotId)?.pageNumber ?? null;
  }, [annotations, flashedAnnotId]);

  const filteredAllAnnotations = useMemo(() => {
    const q = annotSearch.trim().toLowerCase();
    return [...annotations]
      .sort((a, b) => {
        if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
        return compareAnnotsInPage(a, b);
      })
      .filter((a) => {
        if (onlyWithComments && !a.contents.trim()) return false;
        if (!q) return true;
        return (
          a.contents.toLowerCase().includes(q) ||
          a.selectedText.toLowerCase().includes(q) ||
          a.author.toLowerCase().includes(q) ||
          `page ${a.pageNumber}`.includes(q)
        );
      });
  }, [annotations, annotSearch, onlyWithComments, compareAnnotsInPage]);

  const totalCommentsCount = useMemo(
    () => annotations.filter((a) => a.contents.trim().length > 0).length,
    [annotations]
  );

  const zoomPercent = Math.round(scale * 100);

  const handleZoomOut = () => {
    setFitWidthMode(false);
    setScale((s) => Math.max(ZOOM_MIN, Math.round((s - ZOOM_STEP) * 100) / 100));
  };
  const handleZoomIn = () => {
    setFitWidthMode(false);
    setScale((s) => Math.min(ZOOM_MAX, Math.round((s + ZOOM_STEP) * 100) / 100));
  };

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      jumpToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const toggleOutlineExpand = (id: string) => {
    setExpandedOutlineIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderOutlineItems = (entries: PdfOutlineEntry[], depth = 0): React.ReactNode =>
    entries.map((entry) => {
      const hasChildren = entry.children.length > 0;
      const isExpanded = expandedOutlineIds.has(entry.id);
      const isCurrent =
        entry.pageNumber !== null &&
        currentPage === entry.pageNumber;

      return (
        <div key={entry.id}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className={`group flex items-center gap-1 pr-2 py-1.5 rounded-md text-[12.5px] transition-colors ${
              isCurrent
                ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] font-medium'
                : 'text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleOutlineExpand(entry.id)}
                className="w-4 h-4 flex items-center justify-center rounded text-[#767676] dark:text-[#9A9A9A] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] shrink-0 cursor-pointer"
                aria-label={isExpanded ? 'Collapse section' : 'Expand section'}
              >
                {isExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            <button
              type="button"
              disabled={entry.pageNumber === null}
              onClick={() => entry.pageNumber !== null && jumpToPage(entry.pageNumber)}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-default"
            >
              <span className="truncate">{entry.title}</span>
              {entry.pageNumber !== null && (
                <span className="text-[11px] tabular-nums text-[#767676] dark:text-[#8A8A8A] shrink-0">
                  {entry.pageNumber}
                </span>
              )}
            </button>
          </div>
          {hasChildren && isExpanded && (
            <div className="mt-0.5">{renderOutlineItems(entry.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  const renderAnnotationCard = (annot: PdfAnnotationItem, showPageLabel: boolean) => {
    const isSelected = selectedAnnotId === annot.id;
    const isEditing = editingAnnotId === annot.id;
    const dateLabel = formatAnnotationTimestamp(annot.modifiedAt);

    return (
      <div
        key={annot.id}
        onClick={() => jumpToPage(annot.pageNumber, annot)}
        className={`group rounded-lg p-2.5 border transition-colors cursor-pointer ${
          isSelected
            ? 'bg-white dark:bg-[#2F2F33] border-[#0067C0]/45 dark:border-[#60CDFF]/45 shadow-xs'
            : 'bg-[#FAFAFC] dark:bg-[#252528] border-black/[0.06] dark:border-white/[0.06] hover:border-black/[0.12] dark:hover:border-white/[0.14]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
              style={{ backgroundColor: annot.hexColor }}
            />
            {showPageLabel && (
              <span className="text-[11px] font-semibold tabular-nums text-[#4A4A4A] dark:text-[#DCDCDC] whitespace-nowrap shrink-0">
                Page {annot.pageNumber}
              </span>
            )}
            <span className="text-[11px] text-[#767676] dark:text-[#9A9A9A] truncate">
              {annot.author || 'Highlight'}
              {dateLabel ? ` · ${dateLabel}` : ''}
            </span>
          </div>

          <div
            className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {annot.selectedText && (
              <button
                type="button"
                onClick={() => handleCopyQuote(annot.selectedText)}
                title="Copy quoted text"
                className="p-1 rounded text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Copy className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectedAnnotId(annot.id);
                setEditingAnnotId(annot.id);
                setDraftComment(annot.contents);
              }}
              title={annot.contents ? 'Edit comment' : 'Add comment'}
              className="p-1 rounded text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <MessageSquarePlus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteAnnotation(annot)}
              title="Delete annotation"
              className="p-1 rounded text-[#6B6B6B] dark:text-[#9A9A9A] hover:text-[#C42B1C] dark:hover:text-[#FF8A80] hover:bg-[#C42B1C]/10 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Highlighted quoted passage */}
        {annot.selectedText ? (
          <p className="text-[12px] leading-[1.45] text-[#4A4A4A] dark:text-[#C8C8CE] line-clamp-3 mb-1.5 bg-black/[0.025] dark:bg-white/[0.03] rounded px-2 py-1">
            “{annot.selectedText}”
          </p>
        ) : annot.subtype === 'Text' ? (
          <div className="flex items-center gap-1 text-[11px] text-[#767676] dark:text-[#9A9A9A] mb-1">
            <StickyNote className="w-3 h-3" />
            <span>Sticky note</span>
          </div>
        ) : (
          <p className="text-[11px] italic text-[#8A8A8A] mb-1">Highlighted passage</p>
        )}

        {/* Comment view or inline editor */}
        {isEditing ? (
          <div className="mt-1.5 space-y-2" onClick={(e) => e.stopPropagation()}>
            <textarea
              autoFocus
              rows={2}
              value={draftComment}
              onChange={(e) => setDraftComment(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveComment(annot, draftComment);
                } else if (e.key === 'Escape') {
                  setEditingAnnotId(null);
                }
              }}
              placeholder="Write a comment…"
              className="w-full rounded-md px-2 py-1.5 text-[12px] bg-white dark:bg-[#1E1E21] border border-black/[0.12] dark:border-white/[0.14] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF] resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {PDF_HIGHLIGHT_COLORS.map((preset) => {
                  const active = annot.hexColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      onClick={() => void handleChangeAnnotColor(annot, preset)}
                      style={{ backgroundColor: preset.hex }}
                      className={`w-3.5 h-3.5 rounded-full cursor-pointer border transition-transform ${
                        active
                          ? 'border-[#1A1A1A] dark:border-white scale-110'
                          : 'border-black/15 hover:scale-110'
                      }`}
                    />
                  );
                })}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingAnnotId(null)}
                  className="h-6 px-2 rounded text-[11px] text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingAnnot}
                  onClick={() => void handleSaveComment(annot, draftComment)}
                  className="h-6 px-2.5 rounded text-[11px] font-medium bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414] hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        ) : annot.contents.trim().length > 0 ? (
          <p className="text-[12.5px] leading-[1.45] text-[#1A1A1A] dark:text-[#F3F3F3] whitespace-pre-wrap break-words">
            {annot.contents}
          </p>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedAnnotId(annot.id);
              setEditingAnnotId(annot.id);
              setDraftComment('');
            }}
            className="text-[11px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer"
          >
            + Add comment
          </button>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-[#F5F5F7] dark:bg-[#1E1E20] text-[#5C5C5C] dark:text-[#B4B4B4]">
        <Loader2 className="w-6 h-6 animate-spin text-[#0067C0] dark:text-[#60CDFF]" />
        <p className="text-[13px]">Loading PDF document…</p>
      </div>
    );
  }

  if (loadError || !pdfDoc) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-center bg-[#F5F5F7] dark:bg-[#1E1E20]">
        <FileText className="w-8 h-8 text-[#8A8A8A]" />
        <h3 className="text-[14px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
          Unable to load PDF
        </h3>
        <p className="max-w-md text-[12.5px] text-[#6B6B6B] dark:text-[#9A9A9A]">
          {loadError || 'The PDF data could not be read.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F3F3F5] dark:bg-[#1D1D1F] overflow-hidden select-none">
      {/* Compact PDF Reader Command Bar */}
      <div className="h-10 shrink-0 px-2.5 flex items-center justify-between gap-2 bg-white/95 dark:bg-[#27272A]/95 border-b border-black/[0.07] dark:border-white/[0.07] overflow-x-auto no-scrollbar">
        {/* Left controls: TOC toggle + Page navigation */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowLeftRail((v) => !v)}
            title="Toggle Table of Contents & Pages"
            className={`h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              showLeftRail
                ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            {!compact && <span>Contents</span>}
          </button>

          <span className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.1] mx-0.5 shrink-0" />

          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => jumpToPage(currentPage - 1)}
            title="Previous page"
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer disabled:cursor-default shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form onSubmit={handlePageInputSubmit} className="flex items-center gap-1 shrink-0">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Current page number"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed) && parsed !== currentPage) {
                  jumpToPage(parsed);
                } else {
                  setPageInput(String(currentPage));
                }
              }}
              className="w-11 h-6 rounded border border-black/[0.1] dark:border-white/[0.12] bg-[#F7F7F9] dark:bg-[#1E1E21] text-center text-[12px] tabular-nums text-[#1A1A1A] dark:text-[#F3F3F3] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
            />
            <span className="text-[12px] tabular-nums text-[#6B6B6B] dark:text-[#9A9A9A] whitespace-nowrap">
              / {numPages}
            </span>
          </form>

          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => jumpToPage(currentPage + 1)}
            title="Next page"
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer disabled:cursor-default shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Center controls: Zoom + Highlight Color Palette */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={scale <= ZOOM_MIN}
            title="Zoom out"
            className="w-6 h-6 rounded inline-flex items-center justify-center text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer shrink-0"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[40px] text-center text-[12px] tabular-nums text-[#333333] dark:text-[#E2E2E2] whitespace-nowrap">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={scale >= ZOOM_MAX}
            title="Zoom in"
            className="w-6 h-6 rounded inline-flex items-center justify-center text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFitWidthMode(true);
              setScale(computeFitWidthScale());
            }}
            title="Fit page width"
            className={`h-6 px-2 rounded text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              fitWidthMode
                ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
            }`}
          >
            <Maximize2 className="w-3 h-3 inline mr-1 -mt-0.5" />
            Fit
          </button>

          {!compact && (
            <>
              <span className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.1] mx-1 shrink-0" />
              <button
                type="button"
                onClick={() => setHighlightToolActive((v) => !v)}
                title="Select any text on the page to highlight or comment (Alt+click to add a sticky note)"
                className={`h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  highlightToolActive
                    ? 'bg-[#F5C74C]/30 text-[#5A4200] dark:text-[#FFE082] ring-1 ring-[#F5C74C]/70'
                    : 'text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span>Highlight</span>
              </button>

              <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Highlight color">
                {PDF_HIGHLIGHT_COLORS.map((preset) => {
                  const selected = activeColor.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={`Highlight color: ${preset.label}`}
                      onClick={() => setActiveColor(preset)}
                      style={{ backgroundColor: preset.hex }}
                      className={`w-4 h-4 rounded-full cursor-pointer border transition-transform shrink-0 ${
                        selected
                          ? 'border-[#1A1A1A] dark:border-white scale-110 ring-1 ring-offset-1 ring-black/15 dark:ring-offset-[#27272A]'
                          : 'border-black/15 hover:scale-110'
                      }`}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Right controls: Comments & Highlights rail toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {savingAnnot && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
          )}
          <button
            type="button"
            onClick={() => setShowRightRail((v) => !v)}
            title="Toggle Highlights & Comments"
            className={`h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              showRightRail
                ? 'bg-[#0067C0]/10 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#4A4A4A] dark:text-[#D0D0D0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            {!compact && <span>Comments</span>}
            <span className="text-[11px] tabular-nums opacity-80">{annotations.length}</span>
          </button>
        </div>
      </div>

      {/* Main 3-column Body */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Left Sidebar: Table of Contents & Page Thumbnails */}
        {showLeftRail && (
          <aside
            className={`${
              compact
                ? 'absolute left-0 top-0 bottom-0 z-30 w-[236px] shadow-xl'
                : 'w-[244px] shrink-0'
            } flex flex-col bg-white dark:bg-[#242427] border-r border-black/[0.07] dark:border-white/[0.07] overflow-hidden`}
          >
            <div className="h-9 px-2 flex items-center justify-between gap-1 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
              <div className="flex items-center gap-0.5 bg-black/[0.04] dark:bg-white/[0.06] p-0.5 rounded-md flex-1">
                <button
                  type="button"
                  onClick={() => setLeftTab('toc')}
                  className={`flex-1 h-6 rounded text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    leftTab === 'toc'
                      ? 'bg-white dark:bg-[#35353A] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A8A8A8]'
                  }`}
                >
                  Contents
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab('pages')}
                  className={`flex-1 h-6 rounded text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    leftTab === 'pages'
                      ? 'bg-white dark:bg-[#35353A] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A8A8A8]'
                  }`}
                >
                  Pages
                </button>
              </div>
              {compact && (
                <button
                  type="button"
                  onClick={() => setShowLeftRail(false)}
                  className="p-1 rounded text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {leftTab === 'toc' ? (
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                {scanningOutline && (
                  <div className="flex items-center gap-2 px-2 py-2 text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    <span>Scanning sections…</span>
                  </div>
                )}
                {!scanningOutline && outline.length === 0 ? (
                  <div className="px-3 py-8 text-center space-y-1.5">
                    <ListTree className="w-6 h-6 mx-auto text-[#9A9A9A] opacity-60" />
                    <p className="text-[12px] font-medium text-[#4A4A4A] dark:text-[#D0D0D0]">
                      No table of contents
                    </p>
                    <p className="text-[11px] text-[#767676] dark:text-[#8A8A8A]">
                      Switch to Pages to browse thumbnails.
                    </p>
                  </div>
                ) : (
                  <>
                    {outlineIsAuto && outline.length > 0 && (
                      <div className="px-2 pb-1.5 text-[10.5px] font-medium text-[#767676] dark:text-[#8A8A8A]">
                        Detected sections
                      </div>
                    )}
                    {renderOutlineItems(outline)}
                  </>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-2 grid grid-cols-1 gap-1.5">
                {Array.from({ length: numPages }, (_, i) => i + 1).map((pg) => (
                  <PdfThumbnailItem
                    key={pg}
                    pdfDoc={pdfDoc}
                    pageNumber={pg}
                    isActive={currentPage === pg}
                    annotationCount={annotationsByPage.get(pg)?.length ?? 0}
                    onJump={jumpToPage}
                  />
                ))}
              </div>
            )}
          </aside>
        )}

        {/* Scrollable PDF Viewport */}
        <div
          ref={scrollContainerRef}
          onMouseDown={() => {
            // Clicking bare background dismisses the selection action bar
            if (pendingSelection) {
              setPendingSelection(null);
            }
          }}
          className="flex-1 min-w-0 overflow-y-auto overflow-x-auto bg-[#EBEBEF] dark:bg-[#19191C] relative"
        >
          <div
            ref={contentWrapperRef}
            className="relative py-5 px-3 sm:px-6 flex flex-col items-center gap-4 min-w-full w-max"
          >
            {/* Floating Text Selection Highlight & Comment Toolbar */}
            {pendingSelection && (
              <div
                style={{
                  left: `${Math.max(
                    130,
                    Math.min(
                      pendingSelection.anchorX,
                      Math.max(130, (contentWrapperRef.current?.scrollWidth ?? 9999) - 130)
                    )
                  )}px`,
                  top: `${Math.max(8, pendingSelection.anchorY - 46)}px`,
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                className="absolute -translate-x-1/2 z-40 flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white dark:bg-[#2E2E32] border border-black/[0.12] dark:border-white/[0.14] shadow-[0_6px_22px_rgba(0,0,0,0.18)] whitespace-nowrap"
              >
                <div className="flex items-center gap-1 pr-1 border-r border-black/[0.08] dark:border-white/[0.1]">
                  {PDF_HIGHLIGHT_COLORS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={`Highlight ${preset.label}`}
                      onClick={() => void createHighlightFromSelection(preset, false)}
                      style={{ backgroundColor: preset.hex }}
                      className="w-5 h-5 rounded-full border border-black/15 cursor-pointer hover:scale-110 transition-transform"
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void createHighlightFromSelection(activeColor, true)}
                  className="h-6 px-2 rounded-md inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
                  <span>Comment</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingSelection(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="p-0.5 rounded text-[#767676] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                  aria-label="Cancel highlight"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {pageDims.map((dims, idx) => {
              const pgNum = idx + 1;
              return (
                <PdfPageView
                  key={pgNum}
                  pdfDoc={pdfDoc}
                  pageNumber={pgNum}
                  pageDims={dims}
                  scale={scale}
                  isNearViewport={nearPages.has(pgNum)}
                  annotations={annotationsByPage.get(pgNum) ?? EMPTY_ANNOTATIONS}
                  selectedAnnotId={selectedAnnotPage === pgNum ? selectedAnnotId : null}
                  flashedAnnotId={flashedAnnotPage === pgNum ? flashedAnnotId : null}
                  highlightToolActive={highlightToolActive}
                  onRegisterEl={registerPageEl}
                  onPageDimsResolved={handlePageDimsResolved}
                  onSelectAnnotation={handleSelectAnnotationFromPage}
                  onTextSelectionEnd={handleTextSelectionEnd}
                  onStickyNoteClick={handleCreateStickyNote}
                />
              );
            })}
          </div>
        </div>

        {/* Right Sidebar: Active Page Comments + All Highlights & Comments */}
        {showRightRail && (
          <aside
            className={`${
              compact
                ? 'absolute right-0 top-0 bottom-0 z-30 w-[264px] shadow-xl'
                : 'w-[288px] shrink-0'
            } flex flex-col bg-white dark:bg-[#242427] border-l border-black/[0.07] dark:border-white/[0.07] overflow-hidden`}
          >
            <div className="h-9 px-2 flex items-center justify-between gap-1 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
              <div className="flex items-center gap-0.5 bg-black/[0.04] dark:bg-white/[0.06] p-0.5 rounded-md flex-1">
                <button
                  type="button"
                  onClick={() => setRightTab('page')}
                  className={`flex-1 h-6 rounded text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    rightTab === 'page'
                      ? 'bg-white dark:bg-[#35353A] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A8A8A8]'
                  }`}
                >
                  Page {currentPage} ({activePageAnnotations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('all')}
                  className={`flex-1 h-6 rounded text-[11.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    rightTab === 'all'
                      ? 'bg-white dark:bg-[#35353A] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                      : 'text-[#5C5C5C] dark:text-[#A8A8A8]'
                  }`}
                >
                  All ({annotations.length})
                </button>
              </div>
              {compact && (
                <button
                  type="button"
                  onClick={() => setShowRightRail(false)}
                  className="p-1 rounded text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {rightTab === 'all' && (
              <div className="p-2 border-b border-black/[0.06] dark:border-white/[0.06] space-y-2 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8A8A8A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={annotSearch}
                    onChange={(e) => setAnnotSearch(e.target.value)}
                    placeholder="Search highlights or comments…"
                    className="w-full h-7 pl-7.5 pr-2 rounded-md text-[12px] bg-[#F5F5F7] dark:bg-[#1C1C1F] border border-black/[0.07] dark:border-white/[0.09] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#767676] dark:text-[#9A9A9A] tabular-nums">
                    {annotations.length} highlights · {totalCommentsCount} comments
                  </span>
                  <button
                    type="button"
                    onClick={() => setOnlyWithComments((v) => !v)}
                    className={`px-1.5 py-0.5 rounded font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      onlyWithComments
                        ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                        : 'text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Comments only
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {rightTab === 'page' ? (
                activePageAnnotations.length === 0 ? (
                  <div className="px-3 py-8 text-center space-y-1.5">
                    <Highlighter className="w-6 h-6 mx-auto text-[#9A9A9A] opacity-60" />
                    <p className="text-[12px] font-medium text-[#4A4A4A] dark:text-[#D0D0D0]">
                      No highlights on page {currentPage}
                    </p>
                    <p className="text-[11px] leading-[1.45] text-[#767676] dark:text-[#8A8A8A]">
                      Select any text on the page to highlight or add a comment.
                    </p>
                    {annotations.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRightTab('all')}
                        className="mt-2 text-[11.5px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:underline cursor-pointer"
                      >
                        View all {annotations.length} in document →
                      </button>
                    )}
                  </div>
                ) : (
                  activePageAnnotations.map((a) => renderAnnotationCard(a, false))
                )
              ) : filteredAllAnnotations.length === 0 ? (
                <div className="px-3 py-8 text-center space-y-1.5">
                  <MessageSquareText className="w-6 h-6 mx-auto text-[#9A9A9A] opacity-60" />
                  <p className="text-[12px] font-medium text-[#4A4A4A] dark:text-[#D0D0D0]">
                    {annotations.length === 0 ? 'No highlights yet' : 'No matching annotations'}
                  </p>
                  <p className="text-[11px] text-[#767676] dark:text-[#8A8A8A]">
                    {annotations.length === 0
                      ? 'Select text on any page to highlight or comment.'
                      : 'Try clearing your search or filter.'}
                  </p>
                </div>
              ) : (
                filteredAllAnnotations.map((a) => renderAnnotationCard(a, true))
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
