import { WorkspaceNode } from '../types/notes';
import {
  findWikiLinks,
  getNoteStem,
  normalizeWikiTarget,
  resolveWikiLinkTarget,
} from './backlinksUtils';
import { extractNoteLabels } from './frontmatterUtils';
import { isFlowchartFile, isPdfFile } from './localFs';

export interface MindmapNode {
  id: string;
  title: string;
  fileName: string;
  folder: string | null;
  labels: string[];
  isVirtual: boolean;
  virtualTarget?: string;
  inDegree: number;
  outDegree: number;
  degree: number;
  isFilterMatch: boolean;
  x: number;
  y: number;
}

export interface MindmapEdge {
  id: string;
  sourceId: string;
  targetId: string;
  count: number;
  mutual: boolean;
}

export interface MindmapCollection {
  id: string;
  defaultTitle: string;
  hubNodeId: string;
  nodeIds: string[];
  edgeCount: number;
  colorIndex: number;
}

export interface MindmapCollectionBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  headerHeight: number;
}

export interface MindmapLabelSummary {
  label: string;
  count: number;
}

export interface MindmapGraph {
  nodes: MindmapNode[];
  edges: MindmapEdge[];
  collections: MindmapCollection[];
  allLabels: MindmapLabelSummary[];
  unlabeledCount: number;
  totalFilesCount: number;
}

export interface MindmapFilterOptions {
  selectedLabels: string[];
  onlyUnlabeled: boolean;
  includeNeighbors: boolean;
  includeUncreated: boolean;
  onlyLinked: boolean;
}

export interface PersistedMindmapLayout {
  positions: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; scale: number };
  collectionNames?: Record<string, string>;
  updatedAt: number;
}

const MINDMAP_LAYOUT_STORAGE_PREFIX = 'mica-notes-mindmap-layout-v1:';

export function getMindmapLayoutStorageKey(workspaceKey: string): string {
  return `${MINDMAP_LAYOUT_STORAGE_PREFIX}${workspaceKey || 'browser'}`;
}

export function loadPersistedMindmapLayout(workspaceKey: string): PersistedMindmapLayout | null {
  try {
    const raw = localStorage.getItem(getMindmapLayoutStorageKey(workspaceKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMindmapLayout> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const positions: Record<string, { x: number; y: number }> = {};
    if (parsed.positions && typeof parsed.positions === 'object') {
      for (const [id, coord] of Object.entries(parsed.positions)) {
        if (
          coord &&
          typeof coord === 'object' &&
          Number.isFinite(coord.x) &&
          Number.isFinite(coord.y)
        ) {
          positions[id] = { x: coord.x, y: coord.y };
        }
      }
    }

    let viewport: { x: number; y: number; scale: number } | undefined;
    if (
      parsed.viewport &&
      typeof parsed.viewport === 'object' &&
      Number.isFinite(parsed.viewport.x) &&
      Number.isFinite(parsed.viewport.y) &&
      Number.isFinite(parsed.viewport.scale) &&
      parsed.viewport.scale > 0.05 &&
      parsed.viewport.scale <= 5
    ) {
      viewport = {
        x: parsed.viewport.x,
        y: parsed.viewport.y,
        scale: parsed.viewport.scale,
      };
    }

    const collectionNames: Record<string, string> = {};
    if (parsed.collectionNames && typeof parsed.collectionNames === 'object') {
      for (const [cid, name] of Object.entries(parsed.collectionNames)) {
        if (typeof name === 'string' && name.trim()) {
          collectionNames[cid] = name.trim();
        }
      }
    }

    return {
      positions,
      viewport,
      collectionNames,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function savePersistedMindmapLayout(
  workspaceKey: string,
  layout: PersistedMindmapLayout
): void {
  try {
    localStorage.setItem(getMindmapLayoutStorageKey(workspaceKey), JSON.stringify(layout));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function clearPersistedMindmapLayout(workspaceKey: string): void {
  try {
    localStorage.removeItem(getMindmapLayoutStorageKey(workspaceKey));
  } catch {
    // Ignore storage errors
  }
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getNodeRadius(node: MindmapNode): number {
  if (node.isVirtual) return 9;
  return 10 + Math.min(node.degree, 8) * 1.45;
}

/**
 * Computes connected components (undirected) over visible nodes and edges.
 * Every connected component of 2+ linked notes becomes a draggable Collection.
 */
export function computeMindmapCollections(
  nodes: MindmapNode[],
  edges: MindmapEdge[]
): MindmapCollection[] {
  if (nodes.length === 0 || edges.length === 0) return [];

  const nodeById = new Map<string, MindmapNode>();
  const adjacency = new Map<string, Set<string>>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
    adjacency.set(n.id, new Set());
  }

  for (const e of edges) {
    if (!nodeById.has(e.sourceId) || !nodeById.has(e.targetId)) continue;
    adjacency.get(e.sourceId)?.add(e.targetId);
    adjacency.get(e.targetId)?.add(e.sourceId);
  }

  const visited = new Set<string>();
  const collections: MindmapCollection[] = [];

  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const queue: string[] = [n.id];
    visited.add(n.id);
    const componentIds: string[] = [];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      componentIds.push(cur);
      const neighbors = adjacency.get(cur);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    if (componentIds.length < 2) continue;

    const members = componentIds
      .map((id) => nodeById.get(id)!)
      .sort((a, b) => {
        if (b.degree !== a.degree) return b.degree - a.degree;
        if (b.inDegree !== a.inDegree) return b.inDegree - a.inDegree;
        if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
        return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
      });

    const hub = members[0];
    const memberSet = new Set(componentIds);
    let edgeCount = 0;
    for (const e of edges) {
      if (memberSet.has(e.sourceId) && memberSet.has(e.targetId)) {
        edgeCount += 1;
      }
    }

    const sortedIds = [...componentIds].sort();
    collections.push({
      id: `col:${sortedIds.join('|')}`,
      defaultTitle: `${hub.title} Collection`,
      hubNodeId: hub.id,
      nodeIds: sortedIds,
      edgeCount,
      colorIndex: hashString(hub.id) % 6,
    });
  }

  collections.sort((a, b) => {
    if (b.nodeIds.length !== a.nodeIds.length) {
      return b.nodeIds.length - a.nodeIds.length;
    }
    return a.defaultTitle.localeCompare(b.defaultTitle, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });

  return collections;
}

/**
 * Computes the dynamic bounding box around a Collection's current member positions.
 */
export function computeCollectionBounds(
  collection: MindmapCollection,
  nodeMap: Map<string, MindmapNode>
): MindmapCollectionBounds | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let found = 0;

  for (const id of collection.nodeIds) {
    const node = nodeMap.get(id);
    if (!node) continue;
    found += 1;
    const r = getNodeRadius(node);
    const labelHalfW = Math.max(r + 28, Math.min(node.title.length, 26) * 3.55 + 16);
    const bottomExtent = r + (node.labels.length > 0 ? 40 : 28);
    minX = Math.min(minX, node.x - labelHalfW);
    maxX = Math.max(maxX, node.x + labelHalfW);
    minY = Math.min(minY, node.y - r - 18);
    maxY = Math.max(maxY, node.y + bottomExtent);
  }

  if (found === 0) return null;

  const headerHeight = 32;
  const padX = 24;
  const padTop = headerHeight + 18;
  const padBottom = 20;

  const rawWidth = maxX - minX + padX * 2;
  const minHeaderWidth = Math.max(220, Math.min(340, collection.defaultTitle.length * 6.8 + 104));
  const width = Math.max(rawWidth, minHeaderWidth);
  const extraX = (width - rawWidth) / 2;

  return {
    x: minX - padX - extraX,
    y: minY - padTop,
    width,
    height: maxY - minY + padTop + padBottom,
    headerHeight,
  };
}

export function buildMindmapGraph(
  workspaceNodes: WorkspaceNode[],
  options: MindmapFilterOptions,
  savedPositions?: Map<string, { x: number; y: number }>
): MindmapGraph {
  const fileNodes = workspaceNodes.filter(
    (n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name)
  );

  // 1. Collect labels across all workspace files
  const labelsByFileId = new Map<string, string[]>();
  const labelCounts = new Map<string, { label: string; count: number }>();
  let unlabeledCount = 0;

  for (const file of fileNodes) {
    const labels = extractNoteLabels(file.content ?? '');
    labelsByFileId.set(file.id, labels);
    if (labels.length === 0) {
      unlabeledCount += 1;
    } else {
      for (const l of labels) {
        const key = l.toLowerCase();
        const existing = labelCounts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          labelCounts.set(key, { label: l, count: 1 });
        }
      }
    }
  }

  const allLabels = Array.from(labelCounts.values()).sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })
  );

  // 2. Determine which files match the active label filter
  const selectedLower = new Set(options.selectedLabels.map((l) => l.toLowerCase()));
  const hasLabelFilter = selectedLower.size > 0 || options.onlyUnlabeled;

  const matchedFileIds = new Set<string>();
  for (const file of fileNodes) {
    const labels = labelsByFileId.get(file.id) ?? [];
    if (!hasLabelFilter) {
      matchedFileIds.add(file.id);
    } else {
      const matchesLabel = labels.some((l) => selectedLower.has(l.toLowerCase()));
      const matchesUnlabeled = options.onlyUnlabeled && labels.length === 0;
      if (matchesLabel || matchesUnlabeled) {
        matchedFileIds.add(file.id);
      }
    }
  }

  // 3. Extract raw directed WikiLink edges across all workspace files
  interface RawEdge {
    sourceId: string;
    targetId: string;
    targetIsVirtual: boolean;
    virtualTarget?: string;
    virtualTitle?: string;
  }

  const rawEdges: RawEdge[] = [];
  const virtualNodesMap = new Map<string, { id: string; title: string; target: string }>();

  for (const file of fileNodes) {
    const links = findWikiLinks(file.content ?? '');
    for (const link of links) {
      const resolved = resolveWikiLinkTarget(link.target, workspaceNodes, file.parentId);
      if (resolved) {
        if (resolved.id !== file.id) {
          rawEdges.push({
            sourceId: file.id,
            targetId: resolved.id,
            targetIsVirtual: false,
          });
        }
      } else {
        const cleanTarget = normalizeWikiTarget(link.target);
        if (!cleanTarget) continue;
        const vId = `__virtual__:${cleanTarget.toLowerCase()}`;
        if (!virtualNodesMap.has(vId)) {
          virtualNodesMap.set(vId, {
            id: vId,
            title: getNoteStem(cleanTarget),
            target: cleanTarget,
          });
        }
        rawEdges.push({
          sourceId: file.id,
          targetId: vId,
          targetIsVirtual: true,
          virtualTarget: cleanTarget,
          virtualTitle: getNoteStem(cleanTarget),
        });
      }
    }
  }

  // 4. Compute visible node set
  const visibleIds = new Set<string>(matchedFileIds);

  if (hasLabelFilter && options.includeNeighbors) {
    for (const edge of rawEdges) {
      if (edge.targetIsVirtual && !options.includeUncreated) continue;
      if (matchedFileIds.has(edge.sourceId)) {
        visibleIds.add(edge.targetId);
      }
      if (!edge.targetIsVirtual && matchedFileIds.has(edge.targetId)) {
        visibleIds.add(edge.sourceId);
      }
    }
  } else if (!hasLabelFilter && options.includeUncreated) {
    for (const edge of rawEdges) {
      if (edge.targetIsVirtual && visibleIds.has(edge.sourceId)) {
        visibleIds.add(edge.targetId);
      }
    }
  }

  // 5. Aggregate visible edges
  const edgeMap = new Map<string, { sourceId: string; targetId: string; count: number }>();
  const directedPairs = new Set<string>();

  for (const edge of rawEdges) {
    if (!visibleIds.has(edge.sourceId) || !visibleIds.has(edge.targetId)) continue;
    const key = `${edge.sourceId}-->${edge.targetId}`;
    directedPairs.add(key);
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      edgeMap.set(key, {
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        count: 1,
      });
    }
  }

  let edges: MindmapEdge[] = Array.from(edgeMap.values()).map((e) => ({
    id: `${e.sourceId}-->${e.targetId}`,
    sourceId: e.sourceId,
    targetId: e.targetId,
    count: e.count,
    mutual: directedPairs.has(`${e.targetId}-->${e.sourceId}`),
  }));

  // 6. Compute degrees & optionally filter out isolated nodes
  const inDegreeMap = new Map<string, number>();
  const outDegreeMap = new Map<string, number>();

  for (const e of edges) {
    outDegreeMap.set(e.sourceId, (outDegreeMap.get(e.sourceId) ?? 0) + 1);
    inDegreeMap.set(e.targetId, (inDegreeMap.get(e.targetId) ?? 0) + 1);
  }

  const candidateNodes: MindmapNode[] = [];

  for (const file of fileNodes) {
    if (!visibleIds.has(file.id)) continue;
    const inDeg = inDegreeMap.get(file.id) ?? 0;
    const outDeg = outDegreeMap.get(file.id) ?? 0;
    const deg = inDeg + outDeg;
    if (options.onlyLinked && deg === 0) continue;

    candidateNodes.push({
      id: file.id,
      title: getNoteStem(file.name),
      fileName: file.name,
      folder: file.parentId,
      labels: labelsByFileId.get(file.id) ?? [],
      isVirtual: false,
      inDegree: inDeg,
      outDegree: outDeg,
      degree: deg,
      isFilterMatch: matchedFileIds.has(file.id),
      x: 0,
      y: 0,
    });
  }

  if (options.includeUncreated) {
    for (const [vId, v] of virtualNodesMap.entries()) {
      if (!visibleIds.has(vId)) continue;
      const inDeg = inDegreeMap.get(vId) ?? 0;
      if (inDeg === 0) continue;
      candidateNodes.push({
        id: vId,
        title: v.title,
        fileName: `${v.title}.md`,
        folder: null,
        labels: [],
        isVirtual: true,
        virtualTarget: v.target,
        inDegree: inDeg,
        outDegree: 0,
        degree: inDeg,
        isFilterMatch: false,
        x: 0,
        y: 0,
      });
    }
  }

  const finalNodeIds = new Set(candidateNodes.map((n) => n.id));
  edges = edges.filter((e) => finalNodeIds.has(e.sourceId) && finalNodeIds.has(e.targetId));

  // 7. Compute linked-note Collections and run Collection-aware deterministic layout
  const collections = computeMindmapCollections(candidateNodes, edges);
  const positioned = layoutMindmapNodes(candidateNodes, edges, savedPositions, collections);

  return {
    nodes: positioned,
    edges,
    collections,
    allLabels,
    unlabeledCount,
    totalFilesCount: fileNodes.length,
  };
}

function runLocalComponentForce(
  nodes: MindmapNode[],
  edges: MindmapEdge[],
  savedPositions?: Map<string, { x: number; y: number }>
): MindmapNode[] {
  const count = nodes.length;
  if (count === 0) return [];

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // Compute centroid of any saved nodes in this component for seeding new members cleanly nearby
  let savedSumX = 0;
  let savedSumY = 0;
  let savedCount = 0;
  for (const n of nodes) {
    const s = savedPositions?.get(n.id);
    if (s) {
      savedSumX += s.x;
      savedSumY += s.y;
      savedCount += 1;
    }
  }
  const anchorX = savedCount > 0 ? savedSumX / savedCount : 0;
  const anchorY = savedCount > 0 ? savedSumY / savedCount : 0;

  const neighborSavedCentroid = (nodeId: string): { x: number; y: number } | null => {
    if (!savedPositions) return null;
    let sx = 0;
    let sy = 0;
    let c = 0;
    for (const e of edges) {
      const otherId =
        e.sourceId === nodeId ? e.targetId : e.targetId === nodeId ? e.sourceId : null;
      if (!otherId) continue;
      const p = savedPositions.get(otherId);
      if (p) {
        sx += p.x;
        sy += p.y;
        c += 1;
      }
    }
    return c > 0 ? { x: sx / c, y: sy / c } : null;
  };

  const sim = nodes.map((node, idx) => {
    const saved = savedPositions?.get(node.id);
    if (saved) {
      return { ...node, x: saved.x, y: saved.y, vx: 0, vy: 0, pinned: true };
    }
    const h = hashString(node.folder ? `${node.folder}/${node.id}` : node.id);
    const angle = idx * goldenAngle + ((h % 100) / 100) * 0.45;
    if (savedCount > 0) {
      const base = neighborSavedCentroid(node.id) ?? { x: anchorX, y: anchorY };
      const r = 135 + (idx % 3) * 28;
      return {
        ...node,
        x: base.x + Math.cos(angle) * r,
        y: base.y + Math.sin(angle) * r,
        vx: 0,
        vy: 0,
        pinned: false,
      };
    }
    if (count === 2) {
      return {
        ...node,
        x: idx === 0 ? -92 : 92,
        y: idx === 0 ? -8 : 8,
        vx: 0,
        vy: 0,
        pinned: false,
      };
    }
    const radius = 72 + Math.sqrt(idx + 1) * 66;
    return {
      ...node,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
      pinned: false,
    };
  });

  if (sim.every((n) => n.pinned)) {
    return sim.map(({ vx: _vx, vy: _vy, pinned: _pinned, ...rest }) => rest);
  }

  const idxById = new Map<string, number>();
  sim.forEach((n, i) => idxById.set(n.id, i));

  const iterations = savedCount > 0 ? 90 : Math.min(180, Math.max(95, count * 14));
  const repulsion = 25000;
  const idealEdgeLen = 168;
  const springK = 0.048;
  const gravityK = savedCount > 0 ? 0.008 : 0.022;
  const minClearance = 112;

  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / iterations;

    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        let dx = sim[j].x - sim[i].x;
        let dy = sim[j].y - sim[i].y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = 1;
          dy = 0.5;
          distSq = 1.25;
        }
        const dist = Math.sqrt(distSq);
        let force = repulsion / distSq;
        if (dist < minClearance) {
          force += (minClearance - dist) * 0.52;
        }
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        if (!sim[i].pinned) {
          sim[i].vx -= fx;
          sim[i].vy -= fy;
        }
        if (!sim[j].pinned) {
          sim[j].vx += fx;
          sim[j].vy += fy;
        }
      }
    }

    for (const edge of edges) {
      const i = idxById.get(edge.sourceId);
      const j = idxById.get(edge.targetId);
      if (i === undefined || j === undefined) continue;
      const dx = sim[j].x - sim[i].x;
      const dy = sim[j].y - sim[i].y;
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const force = (dist - idealEdgeLen) * springK;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      if (!sim[i].pinned) {
        sim[i].vx += fx;
        sim[i].vy += fy;
      }
      if (!sim[j].pinned) {
        sim[j].vx -= fx;
        sim[j].vy -= fy;
      }
    }

    for (let i = 0; i < count; i++) {
      if (sim[i].pinned) continue;
      sim[i].vx += (anchorX - sim[i].x) * gravityK;
      sim[i].vy += (anchorY - sim[i].y) * gravityK;

      sim[i].vx *= 0.78;
      sim[i].vy *= 0.78;

      const maxStep = 26 * (0.35 + 0.65 * cooling);
      const speed = Math.sqrt(sim[i].vx * sim[i].vx + sim[i].vy * sim[i].vy);
      if (speed > maxStep) {
        sim[i].vx = (sim[i].vx / speed) * maxStep;
        sim[i].vy = (sim[i].vy / speed) * maxStep;
      }

      sim[i].x += sim[i].vx;
      sim[i].y += sim[i].vy;
    }
  }

  return sim.map(({ vx: _vx, vy: _vy, pinned: _pinned, ...rest }) => rest);
}

export function layoutMindmapNodes(
  nodes: MindmapNode[],
  edges: MindmapEdge[],
  savedPositions?: Map<string, { x: number; y: number }>,
  precomputedCollections?: MindmapCollection[]
): MindmapNode[] {
  if (nodes.length === 0) return [];

  const collections = precomputedCollections ?? computeMindmapCollections(nodes, edges);
  const nodeById = new Map<string, MindmapNode>();
  for (const n of nodes) nodeById.set(n.id, n);

  const positionedById = new Map<string, MindmapNode>();
  const collectionMemberIds = new Set<string>();

  interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  const occupiedBoxes: Box[] = [];
  const freshCollections: Array<{
    collection: MindmapCollection;
    localNodes: MindmapNode[];
    localBounds: MindmapCollectionBounds;
  }> = [];

  for (const col of collections) {
    col.nodeIds.forEach((id) => collectionMemberIds.add(id));
    const members = col.nodeIds
      .map((id) => nodeById.get(id))
      .filter((n): n is MindmapNode => Boolean(n));
    const memberSet = new Set(col.nodeIds);
    const localEdges = edges.filter(
      (e) => memberSet.has(e.sourceId) && memberSet.has(e.targetId)
    );

    const anySaved = members.some((m) => Boolean(savedPositions?.get(m.id)));
    const laidOut = runLocalComponentForce(members, localEdges, savedPositions);

    const localMap = new Map<string, MindmapNode>();
    laidOut.forEach((n) => localMap.set(n.id, n));
    const bounds = computeCollectionBounds(col, localMap);

    if (anySaved) {
      laidOut.forEach((n) => positionedById.set(n.id, n));
      if (bounds) {
        occupiedBoxes.push({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        });
      }
    } else if (bounds) {
      // Shift local nodes so local bounding box starts cleanly at (0, 0)
      const normalized = laidOut.map((n) => ({
        ...n,
        x: n.x - bounds.x,
        y: n.y - bounds.y,
      }));
      freshCollections.push({
        collection: col,
        localNodes: normalized,
        localBounds: { ...bounds, x: 0, y: 0 },
      });
    }
  }

  // Pack all fresh (unsaved) Collections into a tidy non-overlapping shelf grid
  if (freshCollections.length > 0) {
    const gap = 72;
    const totalArea = freshCollections.reduce(
      (sum, item) => sum + (item.localBounds.width + gap) * (item.localBounds.height + gap),
      0
    );
    const maxSingleW = Math.max(...freshCollections.map((c) => c.localBounds.width));
    const targetRowWidth = Math.max(maxSingleW, 920, Math.sqrt(totalArea) * 1.45);

    interface ShelfRow {
      items: typeof freshCollections;
      width: number;
      height: number;
    }

    const rows: ShelfRow[] = [];
    let currentRow: ShelfRow = { items: [], width: 0, height: 0 };

    for (const item of freshCollections) {
      const nextWidth =
        currentRow.items.length === 0
          ? item.localBounds.width
          : currentRow.width + gap + item.localBounds.width;
      if (currentRow.items.length > 0 && nextWidth > targetRowWidth) {
        rows.push(currentRow);
        currentRow = {
          items: [item],
          width: item.localBounds.width,
          height: item.localBounds.height,
        };
      } else {
        currentRow.items.push(item);
        currentRow.width = nextWidth;
        currentRow.height = Math.max(currentRow.height, item.localBounds.height);
      }
    }
    if (currentRow.items.length > 0) {
      rows.push(currentRow);
    }

    const totalPackHeight =
      rows.reduce((sum, r) => sum + r.height, 0) + Math.max(0, rows.length - 1) * gap;

    let originCenterX = 0;
    let cursorY = -totalPackHeight / 2;

    // If user already has saved Collections, place brand-new Collections cleanly below them
    if (occupiedBoxes.length > 0) {
      const minSavedX = Math.min(...occupiedBoxes.map((b) => b.x));
      const maxSavedX = Math.max(...occupiedBoxes.map((b) => b.x + b.width));
      const maxSavedY = Math.max(...occupiedBoxes.map((b) => b.y + b.height));
      originCenterX = (minSavedX + maxSavedX) / 2;
      cursorY = maxSavedY + 88;
    }

    for (const row of rows) {
      let cursorX = originCenterX - row.width / 2;
      for (const item of row.items) {
        const offsetX = cursorX;
        const offsetY = cursorY + (row.height - item.localBounds.height) / 2;
        for (const n of item.localNodes) {
          positionedById.set(n.id, {
            ...n,
            x: n.x + offsetX,
            y: n.y + offsetY,
          });
        }
        occupiedBoxes.push({
          x: offsetX,
          y: offsetY,
          width: item.localBounds.width,
          height: item.localBounds.height,
        });
        cursorX += item.localBounds.width + gap;
      }
      cursorY += row.height + gap;
    }
  }

  // Place standalone (unlinked) notes
  const unsavedSingletons: MindmapNode[] = [];
  for (const n of nodes) {
    if (collectionMemberIds.has(n.id)) continue;
    const saved = savedPositions?.get(n.id);
    if (saved) {
      positionedById.set(n.id, { ...n, x: saved.x, y: saved.y });
      occupiedBoxes.push({
        x: saved.x - 85,
        y: saved.y - 45,
        width: 170,
        height: 95,
      });
    } else {
      unsavedSingletons.push(n);
    }
  }

  if (unsavedSingletons.length > 0) {
    unsavedSingletons.sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    );
    const cols = Math.min(
      6,
      Math.max(1, Math.ceil(Math.sqrt(unsavedSingletons.length * 1.6)))
    );
    const cellW = 190;
    const cellH = 108;
    const rowCount = Math.ceil(unsavedSingletons.length / cols);

    let centerX = 0;
    let startY = -((rowCount - 1) * cellH) / 2;

    if (occupiedBoxes.length > 0) {
      const minX = Math.min(...occupiedBoxes.map((b) => b.x));
      const maxX = Math.max(...occupiedBoxes.map((b) => b.x + b.width));
      const maxY = Math.max(...occupiedBoxes.map((b) => b.y + b.height));
      centerX = (minX + maxX) / 2;
      startY = maxY + 96;
    }

    unsavedSingletons.forEach((n, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const itemsInRow =
        r === rowCount - 1 ? unsavedSingletons.length - r * cols : cols;
      const rowWidth = (itemsInRow - 1) * cellW;
      const x = centerX - rowWidth / 2 + c * cellW;
      const y = startY + r * cellH;
      positionedById.set(n.id, { ...n, x, y });
    });
  }

  return nodes.map((n) => positionedById.get(n.id) ?? n);
}
