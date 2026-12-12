import { WorkspaceNode } from '../types/notes';
import {
  findWikiLinks,
  getNoteStem,
  normalizeWikiTarget,
  resolveWikiLinkTarget,
} from './backlinksUtils';
import { extractNoteLabels } from './frontmatterUtils';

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

export interface MindmapLabelSummary {
  label: string;
  count: number;
}

export interface MindmapGraph {
  nodes: MindmapNode[];
  edges: MindmapEdge[];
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

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function buildMindmapGraph(
  workspaceNodes: WorkspaceNode[],
  options: MindmapFilterOptions,
  savedPositions?: Map<string, { x: number; y: number }>
): MindmapGraph {
  const fileNodes = workspaceNodes.filter((n) => n.type === 'file');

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

  // 7. Run deterministic force-directed layout
  const positioned = layoutMindmapNodes(candidateNodes, edges, savedPositions);

  return {
    nodes: positioned,
    edges,
    allLabels,
    unlabeledCount,
    totalFilesCount: fileNodes.length,
  };
}

export function layoutMindmapNodes(
  nodes: MindmapNode[],
  edges: MindmapEdge[],
  savedPositions?: Map<string, { x: number; y: number }>
): MindmapNode[] {
  if (nodes.length === 0) return [];

  const count = nodes.length;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // Seed positions deterministically using golden spiral + folder grouping hint
  const sim = nodes.map((node, idx) => {
    const saved = savedPositions?.get(node.id);
    if (saved) {
      return { ...node, x: saved.x, y: saved.y, vx: 0, vy: 0, pinned: true };
    }
    const h = hashString(node.folder ? `${node.folder}/${node.id}` : node.id);
    const angle = idx * goldenAngle + ((h % 100) / 100) * 0.35;
    const radius = 85 + Math.sqrt(idx + 1) * 78;
    return {
      ...node,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
      pinned: false,
    };
  });

  if (count === 1) {
    return [{ ...sim[0], x: savedPositions?.get(sim[0].id)?.x ?? 0, y: savedPositions?.get(sim[0].id)?.y ?? 0 }];
  }

  const idxById = new Map<string, number>();
  sim.forEach((n, i) => idxById.set(n.id, i));

  // If every single node already has a saved position, skip auto-simulation
  if (sim.every((n) => n.pinned)) {
    return sim.map(({ vx: _vx, vy: _vy, pinned: _pinned, ...rest }) => rest);
  }

  const iterations = Math.min(180, Math.max(90, count * 12));
  const repulsion = 26000;
  const idealEdgeLen = 175;
  const springK = 0.042;
  const gravityK = 0.018;
  const minClearance = 104;

  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / iterations;

    // Pairwise repulsion & label-clearance collision push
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
          force += (minClearance - dist) * 0.45;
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

    // Spring attraction along backlink edges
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

    // Gentle centering gravity & velocity integration
    for (let i = 0; i < count; i++) {
      if (sim[i].pinned) continue;
      sim[i].vx += -sim[i].x * gravityK;
      sim[i].vy += -sim[i].y * gravityK;

      sim[i].vx *= 0.78;
      sim[i].vy *= 0.78;

      const maxStep = 28 * (0.35 + 0.65 * cooling);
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

export function getNodeRadius(node: MindmapNode): number {
  if (node.isVirtual) return 9;
  return 10 + Math.min(node.degree, 8) * 1.45;
}
