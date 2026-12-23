import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import {
  PDF_HIGHLIGHT_COLORS,
  PdfAnnotationItem,
  PdfAnnotationMutation,
  PdfAnnotationSubtype,
  PdfOutlineEntry,
  PdfPageDimensions,
} from '../types/pdf';

// Configure Vite-bundled pdf.js worker once
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export { pdfjsLib };

const SUPPORTED_SUBTYPES = new Set<PdfAnnotationSubtype>([
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Text',
]);

export function rgbTupleToHex(rgb: [number, number, number]): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(toByte(rgb[0]))}${hex(toByte(rgb[1]))}${hex(toByte(rgb[2]))}`;
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return PDF_HIGHLIGHT_COLORS[0].rgb;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return PDF_HIGHLIGHT_COLORS[0].rgb;
  }
  return [
    Math.round(r * 100) / 100,
    Math.round(g * 100) / 100,
    Math.round(b * 100) / 100,
  ];
}

export function formatPdfDate(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

export function parsePdfDate(raw: string): number | null {
  if (!raw) return null;
  const m = raw.match(
    /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+\-]\d{2}'?\d{2}'?)?/i
  );
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2] ?? '01') - 1;
  const day = Number(m[3] ?? '01');
  const hour = Number(m[4] ?? '00');
  const min = Number(m[5] ?? '00');
  const sec = Number(m[6] ?? '00');
  const tz = m[7] ?? 'Z';

  let utcMs = Date.UTC(year, month, day, hour, min, sec);
  if (tz && tz.toUpperCase() !== 'Z') {
    const sign = tz.startsWith('-') ? 1 : -1;
    const digits = tz.slice(1).replace(/'/g, '');
    const offH = Number(digits.slice(0, 2) || '0');
    const offM = Number(digits.slice(2, 4) || '0');
    utcMs += sign * (offH * 60 + offM) * 60_000;
  }
  return Number.isFinite(utcMs) ? utcMs : null;
}

export function formatAnnotationTimestamp(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export function createAnnotationNm(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mica_${crypto.randomUUID()}`;
  }
  return `mica_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function encodePdfTextObject(text: string): PDFString | PDFHexString {
  // Pure printable ASCII uses PDFString so every reader (including Folio) displays it cleanly
  let isAscii = true;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) {
      isAscii = false;
      break;
    }
  }
  return isAscii ? PDFString.of(text) : PDFHexString.fromText(text);
}

function decodePdfTextValue(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    try {
      return obj.decodeText();
    } catch {
      return obj.asString();
    }
  }
  return '';
}

function readPdfNumberArray(obj: unknown): number[] {
  if (!(obj instanceof PDFArray)) return [];
  const nums: number[] = [];
  for (let i = 0; i < obj.size(); i++) {
    const item = obj.get(i);
    if (item instanceof PDFNumber) {
      nums.push(item.asNumber());
    }
  }
  return nums;
}

export function computeRectFromQuads(
  quadPoints: number[]
): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < quadPoints.length; i += 2) {
    const x = quadPoints[i];
    const y = quadPoints[i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return [0, 0, 0, 0];
  return [minX, minY, maxX, maxY];
}

/**
 * Extracts normalized quad boxes (always [minX, minY, maxX, maxY] per 8-float quad)
 * in PDF user-space for rendering and text hit-testing.
 */
export function quadPointsToBoxes(
  quadPoints: number[],
  fallbackRect: [number, number, number, number]
): Array<{ x1: number; y1: number; x2: number; y2: number }> {
  const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 0; i + 7 < quadPoints.length; i += 8) {
    const ax = quadPoints[i];
    const bx = quadPoints[i + 2];
    const cx = quadPoints[i + 4];
    const dx = quadPoints[i + 6];
    const ay = quadPoints[i + 1];
    const by = quadPoints[i + 3];
    const cy = quadPoints[i + 5];
    const dy = quadPoints[i + 7];
    const x1 = Math.min(ax, bx, cx, dx);
    const x2 = Math.max(ax, bx, cx, dx);
    const y1 = Math.min(ay, by, cy, dy);
    const y2 = Math.max(ay, by, cy, dy);
    if (x2 > x1 && y2 > y1) {
      boxes.push({ x1, y1, x2, y2 });
    }
  }
  if (boxes.length === 0 && fallbackRect[2] > fallbackRect[0] && fallbackRect[3] > fallbackRect[1]) {
    boxes.push({
      x1: fallbackRect[0],
      y1: fallbackRect[1],
      x2: fallbackRect[2],
      y2: fallbackRect[3],
    });
  }
  return boxes;
}

/**
 * Applies a 6-element PDF.js affine transform matrix [a, b, c, d, e, f] to a point.
 */
function applyAffineTransform(x: number, y: number, m: number[]): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

/**
 * Converts a single PDF user-space point into viewport percentage coordinates (0..100),
 * accurately accounting for CropBox/MediaBox origin, UserUnit, and page rotation.
 */
export function pdfPointToViewportPercent(
  x: number,
  y: number,
  dims: PdfPageDimensions
): { leftPct: number; topPct: number } {
  const width = dims.width || 1;
  const height = dims.height || 1;
  if (dims.transform && dims.transform.length === 6) {
    const [vx, vy] = applyAffineTransform(x, y, dims.transform);
    return {
      leftPct: (vx / width) * 100,
      topPct: (vy / height) * 100,
    };
  }
  return {
    leftPct: (x / width) * 100,
    topPct: ((height - y) / height) * 100,
  };
}

/**
 * Converts a PDF user-space box [x1, y1, x2, y2] into viewport percentage rect
 * by transforming all 4 corners (exact under 0/90/180/270 deg rotations and cropped pages).
 */
export function pdfBoxToViewportPercent(
  box: { x1: number; y1: number; x2: number; y2: number },
  dims: PdfPageDimensions
): { leftPct: number; topPct: number; widthPct: number; heightPct: number } {
  const p1 = pdfPointToViewportPercent(box.x1, box.y1, dims);
  const p2 = pdfPointToViewportPercent(box.x2, box.y1, dims);
  const p3 = pdfPointToViewportPercent(box.x1, box.y2, dims);
  const p4 = pdfPointToViewportPercent(box.x2, box.y2, dims);

  const leftPct = Math.min(p1.leftPct, p2.leftPct, p3.leftPct, p4.leftPct);
  const rightPct = Math.max(p1.leftPct, p2.leftPct, p3.leftPct, p4.leftPct);
  const topPct = Math.min(p1.topPct, p2.topPct, p3.topPct, p4.topPct);
  const bottomPct = Math.max(p1.topPct, p2.topPct, p3.topPct, p4.topPct);

  return {
    leftPct,
    topPct,
    widthPct: Math.max(0, rightPct - leftPct),
    heightPct: Math.max(0, bottomPct - topPct),
  };
}

/**
 * Computes the primary viewport percentage rect for an annotation (first highlight quad
 * or sticky note center point) for scroll-to-selection and reading-order sorting.
 */
export function getAnnotationAnchorPercent(
  annot: Pick<PdfAnnotationItem, 'subtype' | 'quadPoints' | 'rect'>,
  dims: PdfPageDimensions
): { leftPct: number; topPct: number; widthPct: number; heightPct: number } {
  if (annot.subtype === 'Text') {
    const cx = (annot.rect[0] + annot.rect[2]) / 2;
    const cy = (annot.rect[1] + annot.rect[3]) / 2;
    const pt = pdfPointToViewportPercent(cx, cy, dims);
    return { leftPct: pt.leftPct, topPct: pt.topPct, widthPct: 0, heightPct: 0 };
  }
  const boxes = quadPointsToBoxes(annot.quadPoints, annot.rect);
  const first = boxes[0];
  if (!first) {
    return { leftPct: 0, topPct: 0, widthPct: 0, heightPct: 0 };
  }
  return pdfBoxToViewportPercent(first, dims);
}

/**
 * Reads all supported PDF annotations directly from the raw PDF binary using pdf-lib,
 * preserving exact Folio fields (/NM, /QuadPoints, /Rect, /Contents, /C, /T, /M).
 */
export async function extractPdfAnnotationsFromBytes(
  bytes: Uint8Array
): Promise<PdfAnnotationItem[]> {
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const pages = doc.getPages();
  const context = doc.context;
  const items: PdfAnnotationItem[] = [];

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const page = pages[pageIdx];
    const pageNumber = pageIdx + 1;
    const annotsEntry = page.node.lookup(PDFName.of('Annots'));
    if (!(annotsEntry instanceof PDFArray)) continue;

    for (let i = 0; i < annotsEntry.size(); i++) {
      const rawRef = annotsEntry.get(i);
      const annotDict =
        rawRef instanceof PDFRef
          ? context.lookupMaybe(rawRef, PDFDict)
          : rawRef instanceof PDFDict
            ? rawRef
            : undefined;
      if (!annotDict) continue;

      const subtypeObj = annotDict.lookup(PDFName.of('Subtype'));
      if (!(subtypeObj instanceof PDFName)) continue;
      const subtypeStr = subtypeObj.decodeText() as PdfAnnotationSubtype;
      if (!SUPPORTED_SUBTYPES.has(subtypeStr)) continue;

      const rectNums = readPdfNumberArray(annotDict.lookup(PDFName.of('Rect')));
      const rect: [number, number, number, number] =
        rectNums.length >= 4
          ? [
              Math.min(rectNums[0], rectNums[2]),
              Math.min(rectNums[1], rectNums[3]),
              Math.max(rectNums[0], rectNums[2]),
              Math.max(rectNums[1], rectNums[3]),
            ]
          : [0, 0, 0, 0];

      const quadNums = readPdfNumberArray(annotDict.lookup(PDFName.of('QuadPoints')));
      const quadPoints =
        quadNums.length >= 8
          ? quadNums
          : subtypeStr === 'Text'
            ? []
            : [rect[0], rect[3], rect[2], rect[3], rect[0], rect[1], rect[2], rect[1]];

      const colorNums = readPdfNumberArray(annotDict.lookup(PDFName.of('C')));
      const colorRgb: [number, number, number] =
        colorNums.length >= 3
          ? [colorNums[0], colorNums[1], colorNums[2]]
          : PDF_HIGHLIGHT_COLORS[0].rgb;

      const nmRaw = decodePdfTextValue(annotDict.lookup(PDFName.of('NM')));
      const fallbackNm =
        rawRef instanceof PDFRef
          ? `ref_${rawRef.objectNumber}_${rawRef.generationNumber}`
          : `annot_p${pageNumber}_${i}`;
      const nm = nmRaw || fallbackNm;

      const contents = decodePdfTextValue(annotDict.lookup(PDFName.of('Contents')));
      const author = decodePdfTextValue(annotDict.lookup(PDFName.of('T')));
      const modifiedRaw = decodePdfTextValue(annotDict.lookup(PDFName.of('M')));

      items.push({
        id: nm,
        nm,
        pageNumber,
        subtype: subtypeStr,
        quadPoints,
        rect,
        colorRgb,
        hexColor: rgbTupleToHex(colorRgb),
        contents,
        author,
        modifiedRaw,
        modifiedAt: parsePdfDate(modifiedRaw),
        selectedText: '',
      });
    }
  }

  return items;
}

/**
 * Extracts the real PDF text covered by each annotation's QuadPoints on a given pdf.js page.
 */
export async function extractQuotedTextForPageAnnotations(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  annotations: PdfAnnotationItem[]
): Promise<Record<string, string>> {
  const pageAnnots = annotations.filter(
    (a) => a.pageNumber === pageNumber && a.subtype !== 'Text'
  );
  if (pageAnnots.length === 0) return {};

  const result: Record<string, string> = {};
  try {
    const page = await pdfDoc.getPage(pageNumber);
    const textContent = await page.getTextContent();

    interface SpanBox {
      str: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }

    const spans: SpanBox[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || !item.str) continue;
      const tx = item.transform;
      const x1 = tx[4];
      const yBase = tx[5];
      const height = Math.max(Math.abs(tx[3]), Math.abs(item.height || 0), 4);
      const width = Math.max(item.width || 0, 1);
      // PDF baseline sits slightly above descenders; cover both descender and ascender
      spans.push({
        str: item.str,
        x1,
        x2: x1 + width,
        y1: yBase - height * 0.25,
        y2: yBase + height * 0.92,
      });
    }

    for (const annot of pageAnnots) {
      const boxes = quadPointsToBoxes(annot.quadPoints, annot.rect);
      const collected: string[] = [];

      for (const box of boxes) {
        const boxH = Math.max(1, box.y2 - box.y1);
        const padY = boxH * 0.35;
        const padX = 1.5;

        const parts: string[] = [];
        for (const sp of spans) {
          // Check vertical overlap first
          const overlapY = Math.min(box.y2 + padY, sp.y2) - Math.max(box.y1 - padY, sp.y1);
          if (overlapY <= 0) continue;
          // Check horizontal overlap
          const overlapX = Math.min(box.x2 + padX, sp.x2) - Math.max(box.x1 - padX, sp.x1);
          if (overlapX <= 0) continue;

          const spanWidth = Math.max(0.01, sp.x2 - sp.x1);
          if (overlapX >= spanWidth * 0.85 || sp.str.length <= 2) {
            parts.push(sp.str);
          } else {
            // Proportional character slice for partial-span highlights (very accurate for justified PDFs like SCOTUS slip opinions)
            const startRatio = Math.max(0, (box.x1 - sp.x1) / spanWidth);
            const endRatio = Math.min(1, (box.x2 - sp.x1) / spanWidth);
            const startIdx = Math.floor(startRatio * sp.str.length);
            const endIdx = Math.ceil(endRatio * sp.str.length);
            const slice = sp.str.slice(Math.max(0, startIdx), Math.min(sp.str.length, endIdx));
            if (slice) parts.push(slice);
          }
        }
        const line = parts.join('').replace(/\s+/g, ' ').trim();
        if (line) collected.push(line);
      }

      const full = collected.join(' ').replace(/\s+/g, ' ').trim();
      if (full) result[annot.nm] = full;
    }
  } catch {
    // Non-fatal; annotations remain clickable even if text extraction fails
  }

  return result;
}

/**
 * Applies one or more add/update/delete annotation mutations directly onto the PDF binary
 * using ISO 32000-1 structures identical to Folio, preserving all untouched annotations verbatim.
 */
export async function applyPdfAnnotationMutations(
  originalBytes: Uint8Array,
  mutations: PdfAnnotationMutation[]
): Promise<Uint8Array> {
  if (mutations.length === 0) return originalBytes;

  const doc = await PDFDocument.load(originalBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const context = doc.context;
  const pages = doc.getPages();

  const ensureAnnotsArray = (pageIndex: number): PDFArray => {
    const page = pages[pageIndex];
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) return existing;
    const arr = context.obj([]);
    page.node.set(PDFName.of('Annots'), arr);
    return arr;
  };

  const findAnnotIndexByNm = (annotsArr: PDFArray, targetNm: string): { idx: number; dict: PDFDict } | null => {
    for (let i = 0; i < annotsArr.size(); i++) {
      const entry = annotsArr.get(i);
      const dict =
        entry instanceof PDFRef
          ? context.lookupMaybe(entry, PDFDict)
          : entry instanceof PDFDict
            ? entry
            : undefined;
      if (!dict) continue;
      const nm = decodePdfTextValue(dict.lookup(PDFName.of('NM')));
      if (nm === targetNm) {
        return { idx: i, dict };
      }
      if (entry instanceof PDFRef && `ref_${entry.objectNumber}_${entry.generationNumber}` === targetNm) {
        return { idx: i, dict };
      }
    }
    return null;
  };

  for (const mut of mutations) {
    if (mut.type === 'add') {
      const a = mut.annotation;
      const pageIdx = a.pageNumber - 1;
      if (pageIdx < 0 || pageIdx >= pages.length) continue;

      const annotsArr = ensureAnnotsArray(pageIdx);
      const roundedQuads = a.quadPoints.map((v) => Math.round(v * 10000) / 10000);
      const roundedRect = a.rect.map((v) => Math.round(v * 10000) / 10000);
      const roundedColor = a.colorRgb.map((v) => Math.round(v * 100) / 100);

      const dictObj: Record<string, unknown> = {
        Type: 'Annot',
        Subtype: a.subtype,
        NM: encodePdfTextObject(a.nm),
        Rect: context.obj(roundedRect),
        Contents: encodePdfTextObject(a.contents ?? ''),
        C: context.obj(roundedColor),
        T: encodePdfTextObject(a.author || 'Mica Notes'),
        M: PDFString.of(a.modifiedRaw || formatPdfDate()),
        F: 4, // Print flag per ISO 32000-1 Table 165
      };
      if (a.subtype !== 'Text') {
        dictObj.QuadPoints = context.obj(roundedQuads);
      } else {
        dictObj.Name = PDFName.of('Comment');
      }

      const annotDict = context.obj(dictObj as Parameters<typeof context.obj>[0]);
      const ref = context.register(annotDict);
      annotsArr.push(ref);
      continue;
    }

    const pageIdx = mut.pageNumber - 1;
    if (pageIdx < 0 || pageIdx >= pages.length) continue;
    const annotsEntry = pages[pageIdx].node.lookup(PDFName.of('Annots'));
    if (!(annotsEntry instanceof PDFArray)) continue;

    const found = findAnnotIndexByNm(annotsEntry, mut.nm);
    if (!found) continue;

    if (mut.type === 'delete') {
      annotsEntry.remove(found.idx);
      continue;
    }

    if (mut.type === 'update') {
      if (mut.contents !== undefined) {
        found.dict.set(PDFName.of('Contents'), encodePdfTextObject(mut.contents));
      }
      if (mut.colorRgb !== undefined) {
        const roundedColor = mut.colorRgb.map((v) => Math.round(v * 100) / 100);
        found.dict.set(PDFName.of('C'), context.obj(roundedColor));
      }
      found.dict.set(PDFName.of('M'), PDFString.of(mut.modifiedRaw || formatPdfDate()));
    }
  }

  return await doc.save();
}

/**
 * Converts the user's current DOM text selection inside a page's text layer into
 * Folio-compatible 8-float PDF user-space QuadPoints and bounding Rect.
 */
export function buildQuadsFromSelection(
  selection: Selection,
  pageContainer: HTMLElement,
  viewport: pdfjsLib.PageViewport,
  textLayerEl?: HTMLElement | null
): { quadPoints: number[]; rect: [number, number, number, number]; selectedText: string } | null {
  if (selection.rangeCount === 0 || selection.isCollapsed) return null;

  const range = selection.getRangeAt(0);
  const containerRect = pageContainer.getBoundingClientRect();
  if (containerRect.width === 0 || containerRect.height === 0) return null;

  const isVisibleOnPage = (r: DOMRect) =>
    r.width > 0.5 &&
    r.height > 1 &&
    r.bottom > containerRect.top &&
    r.top < containerRect.bottom &&
    r.right > containerRect.left &&
    r.left < containerRect.right;

  // Prefer precise client rects from intersecting Text nodes inside the page's TextLayer
  // so <br>, empty wrappers, or cross-page drag overshoots never shift or inflate highlights.
  const rawRects: DOMRect[] = [];
  const pageTextParts: string[] = [];

  if (textLayerEl) {
    const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT);
    const subRange = document.createRange();
    let node: Node | null = walker.nextNode();
    while (node) {
      const parentEl = node.parentElement;
      if (
        node.nodeValue &&
        node.nodeValue.length > 0 &&
        parentEl &&
        !parentEl.classList.contains('endOfContent') &&
        range.intersectsNode(node)
      ) {
        const startOffset = node === range.startContainer ? range.startOffset : 0;
        const endOffset = node === range.endContainer ? range.endOffset : node.nodeValue.length;
        if (endOffset > startOffset) {
          const slice = node.nodeValue.slice(startOffset, endOffset);
          if (slice.trim().length > 0 || rawRects.length > 0) {
            try {
              subRange.setStart(node, startOffset);
              subRange.setEnd(node, endOffset);
              const rects = Array.from(subRange.getClientRects()).filter(isVisibleOnPage);
              if (rects.length > 0) {
                rawRects.push(...rects);
                pageTextParts.push(slice);
              }
            } catch {
              // ignore detached node race
            }
          }
        }
      }
      node = walker.nextNode();
    }
  }

  if (rawRects.length === 0) {
    rawRects.push(...Array.from(range.getClientRects()).filter(isVisibleOnPage));
  }

  if (rawRects.length === 0) return null;

  // Scale DOM pixels into exact viewport pixels so fractional zoom/DPR never shifts coordinates
  const scaleX = viewport.width / containerRect.width;
  const scaleY = viewport.height / containerRect.height;

  interface LocalRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }

  const clipped: LocalRect[] = rawRects.map((r) => ({
    left: Math.max(0, r.left - containerRect.left),
    top: Math.max(0, r.top - containerRect.top),
    right: Math.min(containerRect.width, r.right - containerRect.left),
    bottom: Math.min(containerRect.height, r.bottom - containerRect.top),
  }));

  // Sort reading order (top-to-bottom, then left-to-right)
  clipped.sort((a, b) => {
    const midA = (a.top + a.bottom) / 2;
    const midB = (b.top + b.bottom) / 2;
    const tol = Math.min(a.bottom - a.top, b.bottom - b.top) * 0.55;
    if (Math.abs(midA - midB) <= tol) {
      return a.left - b.left;
    }
    return midA - midB;
  });

  // Merge adjacent/overlapping rects on the same text line so each line is one crisp quad
  const merged: LocalRect[] = [];
  for (const r of clipped) {
    if (r.right - r.left < 0.8 || r.bottom - r.top < 1.5) continue;
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevH = prev.bottom - prev.top;
      const curH = r.bottom - r.top;
      const overlapY = Math.min(prev.bottom, r.bottom) - Math.max(prev.top, r.top);
      const sameLine = overlapY > Math.min(prevH, curH) * 0.45;
      const closeX = r.left - prev.right <= Math.max(prevH, curH) * 1.1;
      if (sameLine && closeX) {
        prev.left = Math.min(prev.left, r.left);
        prev.right = Math.max(prev.right, r.right);
        prev.top = Math.min(prev.top, r.top);
        prev.bottom = Math.max(prev.bottom, r.bottom);
        continue;
      }
    }
    merged.push({ ...r });
  }

  if (merged.length === 0) return null;

  const quadPoints: number[] = [];
  for (const r of merged) {
    // Convert exact viewport px into PDF user-space (handles rotation & CropBox origin)
    const [x1, yTop] = viewport.convertToPdfPoint(r.left * scaleX, r.top * scaleY);
    const [x2, yBottom] = viewport.convertToPdfPoint(r.right * scaleX, r.bottom * scaleY);
    const [x3, y3] = viewport.convertToPdfPoint(r.right * scaleX, r.top * scaleY);
    const [x4, y4] = viewport.convertToPdfPoint(r.left * scaleX, r.bottom * scaleY);
    const xL = Math.min(x1, x2, x3, x4);
    const xR = Math.max(x1, x2, x3, x4);
    const yT = Math.max(yTop, yBottom, y3, y4);
    const yB = Math.min(yTop, yBottom, y3, y4);
    // Exact Folio / ISO 32000-1 QuadPoints vertex order: TL, TR, BL, BR
    quadPoints.push(xL, yT, xR, yT, xL, yB, xR, yB);
  }

  const rect = computeRectFromQuads(quadPoints);
  const fullSelectionText = selection.toString().replace(/\s+/g, ' ').trim();
  const pageSelectionText = pageTextParts.join(' ').replace(/\s+/g, ' ').trim();
  const selectedText =
    pageSelectionText && pageContainer.contains(range.startContainer) && pageContainer.contains(range.endContainer)
      ? fullSelectionText
      : pageSelectionText || fullSelectionText;
  return { quadPoints, rect, selectedText };
}

/**
 * Reads embedded PDF outline (/Outlines bookmarks) and resolves every destination to a 1-based page number.
 */
export async function extractPdfOutline(
  pdfDoc: pdfjsLib.PDFDocumentProxy
): Promise<PdfOutlineEntry[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!rawOutline || rawOutline.length === 0) return [];

    let counter = 0;
    const convertItems = async (items: typeof rawOutline): Promise<PdfOutlineEntry[]> => {
      const out: PdfOutlineEntry[] = [];
      for (const item of items) {
        let pageNumber: number | null = null;
        try {
          let dest: unknown = item.dest;
          if (typeof dest === 'string') {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const pageIdx = await pdfDoc.getPageIndex(dest[0] as Parameters<typeof pdfDoc.getPageIndex>[0]);
            pageNumber = pageIdx + 1;
          }
        } catch {
          pageNumber = null;
        }
        counter += 1;
        const children = item.items?.length ? await convertItems(item.items) : [];
        out.push({
          id: `toc_${counter}`,
          title: (item.title || 'Untitled section').trim(),
          pageNumber,
          children,
        });
      }
      return out;
    };

    return await convertItems(rawOutline);
  } catch {
    return [];
  }
}

/**
 * Smart fallback Table of Contents generator for PDFs without embedded bookmarks
 * (e.g. Supreme Court slip opinions, legal filings, academic papers, reports).
 * Detects opinion headers, Justice concurrences/dissents, Syllabus, and major section headings.
 */
export async function scanAutoPdfOutline(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  signal?: { cancelled: boolean }
): Promise<PdfOutlineEntry[]> {
  const numPages = pdfDoc.numPages;
  const entries: PdfOutlineEntry[] = [];
  let lastOpinionHeader = '';

  const pushEntry = (
    title: string,
    pageNumber: number,
    isChild = false,
    subtitle?: string
  ) => {
    const entry: PdfOutlineEntry = {
      id: `auto_${pageNumber}_${entries.length}_${isChild ? 'c' : 'r'}`,
      title: title.trim(),
      pageNumber,
      children: [],
      isAutoDetected: true,
      subtitle,
    };
    if (isChild && entries.length > 0) {
      entries[entries.length - 1].children.push(entry);
    } else {
      entries.push(entry);
    }
  };

  for (let p = 1; p <= numPages; p++) {
    if (signal?.cancelled) return entries;
    try {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();

      // Reconstruct top lines by Y coordinate
      const lineMap = new Map<number, Array<{ x: number; text: string; fontSize: number }>>();
      let maxFontSizeOnPage = 0;

      for (const item of tc.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const yBucket = Math.round(item.transform[5] / 3) * 3;
        const fontSize = Math.max(Math.abs(item.transform[0]), Math.abs(item.transform[3]));
        if (fontSize > maxFontSizeOnPage) maxFontSizeOnPage = fontSize;
        const list = lineMap.get(yBucket) ?? [];
        list.push({ x: item.transform[4], text: item.str, fontSize });
        lineMap.set(yBucket, list);
      }

      const sortedLines = Array.from(lineMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([y, parts]) => {
          parts.sort((a, b) => a.x - b.x);
          const text = parts
            .map((pt) => pt.text)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          const avgFont =
            parts.reduce((sum, pt) => sum + pt.fontSize, 0) / Math.max(1, parts.length);
          return { y, text, fontSize: avgFont };
        })
        .filter((l) => l.text.length > 0);

      // 1. Supreme Court / Slip Opinion detector (very accurate for SCOTUS rulings)
      const isSlipTitlePage = sortedLines.some((l) =>
        /SUPREME COURT OF THE UNITED STATES/i.test(l.text)
      );

      if (isSlipTitlePage) {
        let sectionLabel = '';
        for (const line of sortedLines) {
          if (
            /^(Syllabus|Opinion of the Court|Opinion of [A-Z][A-Za-z.\s,'-]+|[A-Z][A-Za-z]+,\s*J\.,\s*(concurring|dissenting).*)/i.test(
              line.text
            )
          ) {
            sectionLabel = line.text;
            break;
          }
        }
        const authorLine = sortedLines.find((l) =>
          /^(CHIEF JUSTICE|JUSTICE)\s+[A-Z]+.*(delivered|concurring|dissenting)/i.test(l.text)
        );

        const title = sectionLabel || authorLine?.text || `Section (Page ${p})`;
        if (title !== lastOpinionHeader) {
          lastOpinionHeader = title;
          pushEntry(title, p, false);
        }
        continue;
      }

      // 2. Detect standalone Roman numeral section headings inside opinions / papers (I, II, III, IV, V...)
      for (const line of sortedLines) {
        if (/^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/.test(line.text) && entries.length > 0) {
          const parent = entries[entries.length - 1];
          // Avoid duplicate section numerals within the same opinion
          if (!parent.children.some((c) => c.title === `Part ${line.text}`)) {
            pushEntry(`Part ${line.text}`, p, true);
          }
        }
      }

      // 3. Fallback heading detection for general PDFs without slip-opinion headers
      if (entries.length === 0 && p <= 30 && sortedLines.length > 0) {
        const bodyFont = 10.5;
        for (const line of sortedLines.slice(0, 8)) {
          if (
            line.fontSize >= Math.max(13, bodyFont * 1.25) &&
            line.text.length >= 3 &&
            line.text.length <= 90 &&
            !/^\d+$/.test(line.text)
          ) {
            pushEntry(line.text, p, false);
            break;
          }
        }
      }
    } catch {
      // Skip unreadable page
    }

    // Yield periodically to keep scrolling & interaction responsive on long PDFs
    if (p % 6 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  return entries;
}
