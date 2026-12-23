export type PdfAnnotationSubtype =
  | 'Highlight'
  | 'Underline'
  | 'StrikeOut'
  | 'Squiggly'
  | 'Text';

export interface PdfHighlightColorPreset {
  id: string;
  label: string;
  rgb: [number, number, number];
  hex: string;
}

/**
 * Palette matching the exact Folio RGB colors embedded in compatible PDFs,
 * plus two balanced complementary tones.
 */
export const PDF_HIGHLIGHT_COLORS: PdfHighlightColorPreset[] = [
  { id: 'amber', label: 'Amber', rgb: [0.96, 0.78, 0.3], hex: '#F5C74C' },
  { id: 'sage', label: 'Green', rgb: [0.45, 0.73, 0.56], hex: '#73BA8F' },
  { id: 'coral', label: 'Coral', rgb: [0.85, 0.51, 0.38], hex: '#D98261' },
  { id: 'blue', label: 'Blue', rgb: [0.38, 0.65, 0.92], hex: '#61A6EB' },
  { id: 'violet', label: 'Violet', rgb: [0.68, 0.52, 0.88], hex: '#AD85E0' },
];

export const DEFAULT_PDF_HIGHLIGHT_COLOR = PDF_HIGHLIGHT_COLORS[0];

export interface PdfAnnotationItem {
  /** Stable local React key & identifier (matches PDF /NM when present) */
  id: string;
  /** Exact PDF /NM name attribute (e.g. "folio_...") for lossless round-trip updates */
  nm: string;
  /** 1-based page number */
  pageNumber: number;
  subtype: PdfAnnotationSubtype;
  /**
   * Flat array of 8 floats per quad in PDF user-space (bottom-left origin):
   * [xLeft, yTop, xRight, yTop, xLeft, yBottom, xRight, yBottom]
   */
  quadPoints: number[];
  /** Bounding box [minX, minY, maxX, maxY] in PDF user-space */
  rect: [number, number, number, number];
  /** Normalized RGB components [0..1, 0..1, 0..1] */
  colorRgb: [number, number, number];
  /** Hex representation derived from colorRgb */
  hexColor: string;
  /** Text comment body (/Contents) */
  contents: string;
  /** Annotation author/title (/T) */
  author: string;
  /** Raw PDF /M date string if present, e.g. "D:20261223160941Z" */
  modifiedRaw: string;
  /** Parsed epoch ms when available */
  modifiedAt: number | null;
  /** Underlying PDF text covered by the highlight (extracted asynchronously) */
  selectedText: string;
}

export interface PdfOutlineEntry {
  id: string;
  title: string;
  pageNumber: number | null;
  children: PdfOutlineEntry[];
  isAutoDetected?: boolean;
  subtitle?: string;
}

export type PdfAnnotationMutation =
  | {
      type: 'add';
      annotation: Omit<PdfAnnotationItem, 'selectedText'>;
    }
  | {
      type: 'update';
      nm: string;
      pageNumber: number;
      contents?: string;
      colorRgb?: [number, number, number];
      modifiedRaw?: string;
    }
  | {
      type: 'delete';
      nm: string;
      pageNumber: number;
    };

export interface PdfPageDimensions {
  width: number;
  height: number;
  /** 6-element PDF.js scale=1 viewport transform matrix mapping PDF user-space to viewport px */
  transform?: number[];
  /** Page rotation in degrees (0, 90, 180, 270) */
  rotation?: number;
  /** Effective page viewBox [x0, y0, x1, y1] (CropBox / MediaBox) */
  viewBox?: [number, number, number, number];
}

export interface PdfDocumentStats {
  pageCount: number;
  annotationCount: number;
  commentCount: number;
}
