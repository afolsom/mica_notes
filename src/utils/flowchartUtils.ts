import {
  FlowchartAnchor,
  FlowchartColor,
  FlowchartDocument,
  FlowchartEdge,
  FlowchartNode,
  FlowchartShapeType,
} from '../types/flowchart';
import { WorkspaceNode } from '../types/notes';
import { isFlowchartFile, isPdfFile, stripFlowchartExtension } from './localFs';

export const FLOWCHART_STORAGE_KEY = 'mica_notes_flowcharts_v1';
export const ACTIVE_FLOWCHART_KEY = 'mica_notes_active_flowchart_v1';
export const FLOWCHART_FILE_VERSION = 1;

export type CardinalSide = 'top' | 'right' | 'bottom' | 'left';

export interface Point2D {
  x: number;
  y: number;
}

export interface ComputedEdgeGeometry {
  path: string;
  start: Point2D;
  end: Point2D;
  fromSide: CardinalSide;
  toSide: CardinalSide;
  labelPoint: Point2D;
}

export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getDefaultShapeSize(shape: FlowchartShapeType): { width: number; height: number } {
  switch (shape) {
    case 'decision':
      return { width: 176, height: 112 };
    case 'pill':
      return { width: 172, height: 64 };
    case 'note':
      return { width: 196, height: 88 };
    case 'rectangle':
    default:
      return { width: 188, height: 80 };
  }
}

export function snapToGrid(value: number, step = 12): number {
  return Math.round(value / step) * step;
}

export function getNodeCenter(node: FlowchartNode): Point2D {
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
  };
}

export function getPortPoint(node: FlowchartNode, side: CardinalSide): Point2D {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  switch (side) {
    case 'top':
      return { x: cx, y: node.y };
    case 'right':
      return { x: node.x + node.width, y: cy };
    case 'bottom':
      return { x: cx, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: cy };
  }
}

export function getPortNormal(side: CardinalSide): Point2D {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

export function oppositeSide(side: CardinalSide): CardinalSide {
  switch (side) {
    case 'top':
      return 'bottom';
    case 'right':
      return 'left';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
  }
}

function chooseAutoSideTowardPoint(node: FlowchartNode, targetPt: Point2D): CardinalSide {
  const center = getNodeCenter(node);
  const dx = targetPt.x - center.x;
  const dy = targetPt.y - center.y;
  // Normalize by shape dimensions so wide boxes prefer left/right or top/bottom proportionally
  const nx = dx / Math.max(1, node.width * 0.5);
  const ny = dy / Math.max(1, node.height * 0.5);
  if (Math.abs(nx) >= Math.abs(ny)) {
    return dx >= 0 ? 'right' : 'left';
  }
  return dy >= 0 ? 'bottom' : 'top';
}

export function resolveEdgeSides(
  source: FlowchartNode,
  target: FlowchartNode,
  fromAnchor: FlowchartAnchor,
  toAnchor: FlowchartAnchor
): { fromSide: CardinalSide; toSide: CardinalSide } {
  if (fromAnchor !== 'auto' && toAnchor !== 'auto') {
    return { fromSide: fromAnchor, toSide: toAnchor };
  }

  if (fromAnchor !== 'auto' && toAnchor === 'auto') {
    const startPt = getPortPoint(source, fromAnchor);
    return {
      fromSide: fromAnchor,
      toSide: chooseAutoSideTowardPoint(target, startPt),
    };
  }

  if (fromAnchor === 'auto' && toAnchor !== 'auto') {
    const endPt = getPortPoint(target, toAnchor);
    return {
      fromSide: chooseAutoSideTowardPoint(source, endPt),
      toSide: toAnchor,
    };
  }

  // Both 'auto': pick facing sides based on center-to-center vector
  const sCenter = getNodeCenter(source);
  const tCenter = getNodeCenter(target);
  const dx = tCenter.x - sCenter.x;
  const dy = tCenter.y - sCenter.y;

  // Compute gap along X and Y axes to favor clean non-overlapping axis
  const gapX = Math.abs(dx) - (source.width + target.width) / 2;
  const gapY = Math.abs(dy) - (source.height + target.height) / 2;

  if (gapX >= gapY) {
    const fromSide: CardinalSide = dx >= 0 ? 'right' : 'left';
    return { fromSide, toSide: oppositeSide(fromSide) };
  }
  const fromSide: CardinalSide = dy >= 0 ? 'bottom' : 'top';
  return { fromSide, toSide: oppositeSide(fromSide) };
}

function cubicPointAt(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

function buildElbowPoints(
  start: Point2D,
  end: Point2D,
  fromSide: CardinalSide,
  toSide: CardinalSide
): Point2D[] {
  const n1 = getPortNormal(fromSide);
  const n2 = getPortNormal(toSide);
  const stub = 24;
  const p1 = { x: start.x + n1.x * stub, y: start.y + n1.y * stub };
  const p2 = { x: end.x + n2.x * stub, y: end.y + n2.y * stub };

  const horizontalStart = fromSide === 'left' || fromSide === 'right';
  const horizontalEnd = toSide === 'left' || toSide === 'right';

  if (horizontalStart && horizontalEnd) {
    const midX = (p1.x + p2.x) / 2;
    return [start, p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2, end];
  }
  if (!horizontalStart && !horizontalEnd) {
    const midY = (p1.y + p2.y) / 2;
    return [start, p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2, end];
  }
  if (horizontalStart && !horizontalEnd) {
    return [start, p1, { x: p2.x, y: p1.y }, p2, end];
  }
  return [start, p1, { x: p1.x, y: p2.y }, p2, end];
}

function roundedOrthogonalPath(points: Point2D[], radius = 10): { path: string; labelPoint: Point2D } {
  if (points.length < 2) {
    return { path: '', labelPoint: { x: 0, y: 0 } };
  }
  // Remove redundant collinear / zero-length points cleanly
  const clean: Point2D[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = clean[clean.length - 1];
    const curr = points[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.5) {
      clean.push(curr);
    }
  }
  if (clean.length === 1) {
    return { path: '', labelPoint: clean[0] };
  }
  if (clean.length === 2) {
    return {
      path: `M ${clean[0].x.toFixed(1)} ${clean[0].y.toFixed(1)} L ${clean[1].x.toFixed(1)} ${clean[1].y.toFixed(1)}`,
      labelPoint: {
        x: (clean[0].x + clean[1].x) / 2,
        y: (clean[0].y + clean[1].y) / 2,
      },
    };
  }

  let d = `M ${clean[0].x.toFixed(1)} ${clean[0].y.toFixed(1)}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const pPrev = clean[i - 1];
    const pCurr = clean[i];
    const pNext = clean[i + 1];

    const v1x = pCurr.x - pPrev.x;
    const v1y = pCurr.y - pPrev.y;
    const v2x = pNext.x - pCurr.x;
    const v2y = pNext.y - pCurr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 1) {
      d += ` L ${pCurr.x.toFixed(1)} ${pCurr.y.toFixed(1)}`;
      continue;
    }

    const enterX = pCurr.x - (v1x / len1) * r;
    const enterY = pCurr.y - (v1y / len1) * r;
    const exitX = pCurr.x + (v2x / len2) * r;
    const exitY = pCurr.y + (v2y / len2) * r;

    d += ` L ${enterX.toFixed(1)} ${enterY.toFixed(1)} Q ${pCurr.x.toFixed(1)} ${pCurr.y.toFixed(1)} ${exitX.toFixed(1)} ${exitY.toFixed(1)}`;
  }

  const last = clean[clean.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  const midIdx = Math.floor(clean.length / 2);
  const a = clean[midIdx - 1];
  const b = clean[midIdx];
  return {
    path: d,
    labelPoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
}

export function computeEdgeGeometry(
  source: FlowchartNode,
  target: FlowchartNode,
  edge: FlowchartEdge
): ComputedEdgeGeometry {
  // Self-loop edge support
  if (source.id === target.id) {
    const start = getPortPoint(source, edge.fromAnchor === 'auto' ? 'right' : edge.fromAnchor);
    const end = getPortPoint(target, edge.toAnchor === 'auto' ? 'top' : edge.toAnchor);
    const c1 = { x: start.x + 65, y: start.y - 25 };
    const c2 = { x: end.x + 25, y: end.y - 65 };
    return {
      path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
      start,
      end,
      fromSide: edge.fromAnchor === 'auto' ? 'right' : edge.fromAnchor,
      toSide: edge.toAnchor === 'auto' ? 'top' : edge.toAnchor,
      labelPoint: cubicPointAt(start, c1, c2, end, 0.5),
    };
  }

  const { fromSide, toSide } = resolveEdgeSides(source, target, edge.fromAnchor, edge.toAnchor);
  const start = getPortPoint(source, fromSide);
  const end = getPortPoint(target, toSide);

  if (edge.routing === 'straight') {
    return {
      path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
      start,
      end,
      fromSide,
      toSide,
      labelPoint: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    };
  }

  if (edge.routing === 'elbow') {
    const pts = buildElbowPoints(start, end, fromSide, toSide);
    const { path, labelPoint } = roundedOrthogonalPath(pts, 10);
    return { path, start, end, fromSide, toSide, labelPoint };
  }

  // Smooth normal-aligned cubic Bezier curve
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const handleLen = Math.max(36, Math.min(150, dist * 0.42));
  const n1 = getPortNormal(fromSide);
  const n2 = getPortNormal(toSide);

  const c1 = { x: start.x + n1.x * handleLen, y: start.y + n1.y * handleLen };
  const c2 = { x: end.x + n2.x * handleLen, y: end.y + n2.y * handleLen };

  return {
    path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
    start,
    end,
    fromSide,
    toSide,
    labelPoint: cubicPointAt(start, c1, c2, end, 0.5),
  };
}

export function computeDraftArrowPath(
  start: Point2D,
  fromSide: CardinalSide,
  cursor: Point2D,
  snappedSide?: CardinalSide
): string {
  const dist = Math.hypot(cursor.x - start.x, cursor.y - start.y);
  const handleLen = Math.max(28, Math.min(130, dist * 0.4));
  const n1 = getPortNormal(fromSide);
  const c1 = { x: start.x + n1.x * handleLen, y: start.y + n1.y * handleLen };

  let c2: Point2D;
  if (snappedSide) {
    const n2 = getPortNormal(snappedSide);
    c2 = { x: cursor.x + n2.x * handleLen, y: cursor.y + n2.y * handleLen };
  } else {
    c2 = {
      x: cursor.x - (cursor.x - start.x) * 0.25,
      y: cursor.y - (cursor.y - start.y) * 0.25,
    };
  }

  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${cursor.x.toFixed(1)} ${cursor.y.toFixed(1)}`;
}

export function isPointInsideShape(pt: Point2D, node: FlowchartNode, padding = 6): boolean {
  if (node.shape === 'decision') {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const rx = node.width / 2 + padding;
    const ry = node.height / 2 + padding;
    return Math.abs(pt.x - cx) / rx + Math.abs(pt.y - cy) / ry <= 1.08;
  }
  return (
    pt.x >= node.x - padding &&
    pt.x <= node.x + node.width + padding &&
    pt.y >= node.y - padding &&
    pt.y <= node.y + node.height + padding
  );
}

export function findSnapTargetAtPoint(
  pt: Point2D,
  nodes: FlowchartNode[],
  excludeNodeId?: string
): { nodeId: string; anchor: FlowchartAnchor; point: Point2D; side: CardinalSide } | null {
  const sides: CardinalSide[] = ['top', 'right', 'bottom', 'left'];
  const portSnapRadius = 20;

  // 1. Prefer explicit port snap near any port handle (reverse order = top-most z-order)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (excludeNodeId && node.id === excludeNodeId) continue;
    for (const side of sides) {
      const p = getPortPoint(node, side);
      if (Math.hypot(pt.x - p.x, pt.y - p.y) <= portSnapRadius) {
        return { nodeId: node.id, anchor: side, point: p, side };
      }
    }
  }

  // 2. Otherwise snap onto the body of the node using 'auto' clinging anchor
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (excludeNodeId && node.id === excludeNodeId) continue;
    if (isPointInsideShape(pt, node, 8)) {
      const side = chooseAutoSideTowardPoint(node, pt);
      return {
        nodeId: node.id,
        anchor: 'auto',
        point: getPortPoint(node, side),
        side,
      };
    }
  }

  return null;
}

export function createEmptyFlowchart(name = 'Untitled Flowchart'): FlowchartDocument {
  return {
    id: createId('flow'),
    name,
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

export function createSampleFlowchart(workspaceNodes: WorkspaceNode[]): FlowchartDocument {
  const files = workspaceNodes.filter(
    (n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name)
  );
  const welcomeNote = files.find((f) => f.id === 'Welcome.md') ?? files[0] ?? null;
  const planNote = files.find((f) => f.id.includes('Release Plan')) ?? files[1] ?? null;
  const archNote = files.find((f) => f.id.includes('Architecture')) ?? files[2] ?? null;

  const n1: FlowchartNode = {
    id: createId('shape'),
    shape: 'pill',
    x: 120,
    y: 120,
    width: 180,
    height: 64,
    label: welcomeNote ? welcomeNote.name.replace(/\.(md|markdown|txt)$/i, '') : 'Start Project',
    color: 'blue',
    linkedNoteId: welcomeNote?.id ?? null,
  };

  const n2: FlowchartNode = {
    id: createId('shape'),
    shape: 'decision',
    x: 384,
    y: 96,
    width: 180,
    height: 112,
    label: 'Design Ready?',
    color: 'amber',
  };

  const n3: FlowchartNode = {
    id: createId('shape'),
    shape: 'note',
    x: 648,
    y: 24,
    width: 204,
    height: 84,
    label: archNote ? archNote.name.replace(/\.(md|markdown|txt)$/i, '') : 'System Architecture',
    color: 'neutral',
    linkedNoteId: archNote?.id ?? null,
  };

  const n4: FlowchartNode = {
    id: createId('shape'),
    shape: 'rectangle',
    x: 648,
    y: 204,
    width: 204,
    height: 84,
    label: planNote ? planNote.name.replace(/\.(md|markdown|txt)$/i, '') : 'Ship Milestone',
    color: 'emerald',
    linkedNoteId: planNote?.id ?? null,
  };

  const edges: FlowchartEdge[] = [
    {
      id: createId('edge'),
      fromNodeId: n1.id,
      toNodeId: n2.id,
      fromAnchor: 'auto',
      toAnchor: 'auto',
      routing: 'curved',
      arrowMode: 'forward',
    },
    {
      id: createId('edge'),
      fromNodeId: n2.id,
      toNodeId: n3.id,
      fromAnchor: 'top',
      toAnchor: 'left',
      label: 'Needs review',
      routing: 'curved',
      arrowMode: 'forward',
    },
    {
      id: createId('edge'),
      fromNodeId: n2.id,
      toNodeId: n4.id,
      fromAnchor: 'bottom',
      toAnchor: 'left',
      label: 'Approved',
      routing: 'curved',
      arrowMode: 'forward',
    },
  ];

  return {
    id: createId('flow'),
    name: 'Project Workflow',
    nodes: [n1, n2, n3, n4],
    edges,
    updatedAt: Date.now(),
  };
}

export function loadFlowcharts(workspaceNodes: WorkspaceNode[]): {
  documents: FlowchartDocument[];
  activeId: string;
} {
  try {
    const raw = localStorage.getItem(FLOWCHART_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FlowchartDocument[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const storedActive = localStorage.getItem(ACTIVE_FLOWCHART_KEY);
        const validActive = parsed.find((d) => d.id === storedActive)?.id ?? parsed[0].id;
        return { documents: parsed, activeId: validActive };
      }
    }
  } catch {
    // ignore corrupted cache
  }
  const starter = createSampleFlowchart(workspaceNodes);
  return { documents: [starter], activeId: starter.id };
}

export function saveFlowcharts(documents: FlowchartDocument[], activeId: string): void {
  try {
    localStorage.setItem(FLOWCHART_STORAGE_KEY, JSON.stringify(documents));
    localStorage.setItem(ACTIVE_FLOWCHART_KEY, activeId);
  } catch {
    // ignore storage quota errors
  }
}

export function serializeFlowchartContent(doc: FlowchartDocument): string {
  const payload = {
    version: FLOWCHART_FILE_VERSION,
    name: doc.name,
    nodes: doc.nodes,
    edges: doc.edges,
    updatedAt: doc.updatedAt || Date.now(),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function parseFlowchartContent(
  rawContent: string | undefined,
  fileId: string,
  fileName: string
): FlowchartDocument {
  const displayName = stripFlowchartExtension(fileName) || 'Untitled Flowchart';
  if (!rawContent || !rawContent.trim()) {
    return {
      id: fileId,
      name: displayName,
      nodes: [],
      edges: [],
      updatedAt: Date.now(),
    };
  }

  try {
    const parsed = JSON.parse(rawContent) as Partial<FlowchartDocument> | null;
    if (parsed && typeof parsed === 'object') {
      const validNodes: FlowchartNode[] = Array.isArray(parsed.nodes)
        ? parsed.nodes.filter(
            (n): n is FlowchartNode =>
              Boolean(n) &&
              typeof n === 'object' &&
              typeof n.id === 'string' &&
              typeof n.x === 'number' &&
              typeof n.y === 'number' &&
              typeof n.width === 'number' &&
              typeof n.height === 'number'
          )
        : [];
      const validEdges: FlowchartEdge[] = Array.isArray(parsed.edges)
        ? parsed.edges.filter(
            (e): e is FlowchartEdge =>
              Boolean(e) &&
              typeof e === 'object' &&
              typeof e.id === 'string' &&
              typeof e.fromNodeId === 'string' &&
              typeof e.toNodeId === 'string'
          )
        : [];

      return {
        id: fileId,
        name: displayName,
        nodes: validNodes,
        edges: validEdges,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
  } catch {
    // Gracefully fall back to an empty diagram if file JSON is malformed
  }

  return {
    id: fileId,
    name: displayName,
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

export function readLegacyFlowcharts(): FlowchartDocument[] {
  try {
    const raw = localStorage.getItem(FLOWCHART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FlowchartDocument[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (d) =>
          Boolean(d) &&
          typeof d === 'object' &&
          typeof d.name === 'string' &&
          Array.isArray(d.nodes) &&
          Array.isArray(d.edges)
      );
    }
  } catch {
    // Ignore corrupted legacy cache
  }
  return [];
}

export function rewriteFlowchartFileContentLinkedNoteIds(
  rawContent: string,
  fileId: string,
  fileName: string,
  oldId: string,
  newId: string,
  isFolder: boolean
): { content: string; changed: boolean } {
  const doc = parseFlowchartContent(rawContent, fileId, fileName);
  const oldPrefix = `${oldId}/`;
  let docChanged = false;

  const nextNodes = doc.nodes.map((node) => {
    if (!node.linkedNoteId) return node;
    if (node.linkedNoteId === oldId) {
      docChanged = true;
      return { ...node, linkedNoteId: newId };
    }
    if (isFolder && node.linkedNoteId.startsWith(oldPrefix)) {
      docChanged = true;
      return {
        ...node,
        linkedNoteId: newId + node.linkedNoteId.slice(oldId.length),
      };
    }
    return node;
  });

  if (!docChanged) {
    return { content: rawContent, changed: false };
  }

  return {
    content: serializeFlowchartContent({
      ...doc,
      nodes: nextNodes,
      updatedAt: Date.now(),
    }),
    changed: true,
  };
}

export function rewriteFlowchartLinkedNoteIds(
  documents: FlowchartDocument[],
  oldId: string,
  newId: string,
  isFolder: boolean
): FlowchartDocument[] {
  const oldPrefix = `${oldId}/`;
  let changed = false;

  const nextDocs = documents.map((doc) => {
    let docChanged = false;
    const nextNodes = doc.nodes.map((node) => {
      if (!node.linkedNoteId) return node;
      if (node.linkedNoteId === oldId) {
        docChanged = true;
        return { ...node, linkedNoteId: newId };
      }
      if (isFolder && node.linkedNoteId.startsWith(oldPrefix)) {
        docChanged = true;
        return {
          ...node,
          linkedNoteId: newId + node.linkedNoteId.slice(oldId.length),
        };
      }
      return node;
    });
    if (!docChanged) return doc;
    changed = true;
    return { ...doc, nodes: nextNodes, updatedAt: Date.now() };
  });

  return changed ? nextDocs : documents;
}

export const SHAPE_COLOR_STYLES: Record<
  FlowchartColor,
  {
    label: string;
    swatch: string;
    fillClass: string;
    strokeClass: string;
  }
> = {
  neutral: {
    label: 'Default',
    swatch: '#71717A',
    fillClass: 'fill-white dark:fill-[#2C2C30]',
    strokeClass: 'stroke-[#B8B8C0] dark:stroke-[#55555D]',
  },
  blue: {
    label: 'Blue',
    swatch: '#0067C0',
    fillClass: 'fill-[#F0F7FF] dark:fill-[#1C2A3A]',
    strokeClass: 'stroke-[#5B9BD5] dark:stroke-[#4F9CD6]',
  },
  emerald: {
    label: 'Green',
    swatch: '#16A34A',
    fillClass: 'fill-[#F0FAF3] dark:fill-[#1A2F22]',
    strokeClass: 'stroke-[#5EB57A] dark:stroke-[#499D66]',
  },
  amber: {
    label: 'Amber',
    swatch: '#D97706',
    fillClass: 'fill-[#FFF9EE] dark:fill-[#342917]',
    strokeClass: 'stroke-[#D89A3C] dark:stroke-[#C58C35]',
  },
  rose: {
    label: 'Red',
    swatch: '#DC2626',
    fillClass: 'fill-[#FFF2F2] dark:fill-[#361E20]',
    strokeClass: 'stroke-[#DF7575] dark:stroke-[#C96464]',
  },
  violet: {
    label: 'Violet',
    swatch: '#7C3AED',
    fillClass: 'fill-[#F6F3FF] dark:fill-[#28203A]',
    strokeClass: 'stroke-[#9D84E8] dark:stroke-[#8870D4]',
  },
};
