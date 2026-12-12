import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  FilePlus2,
  FileText,
  Maximize2,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { WorkspaceNode } from '../types/notes';
import {
  buildMindmapGraph,
  getNodeRadius,
  MindmapEdge,
  MindmapNode,
} from '../utils/mindmapUtils';

interface MindmapViewProps {
  workspaceNodes: WorkspaceNode[];
  activeFileId: string | null;
  selectedLabels: string[];
  onChangeSelectedLabels: (labels: string[]) => void;
  onOpenNote: (fileId: string) => void;
  onCreateAndOpenTarget: (target: string) => void;
  onCloseMindmap: () => void;
}

interface ViewportTransform {
  x: number;
  y: number;
  scale: number;
}

export const MindmapView: React.FC<MindmapViewProps> = ({
  workspaceNodes,
  activeFileId,
  selectedLabels,
  onChangeSelectedLabels,
  onOpenNote,
  onCreateAndOpenTarget,
  onCloseMindmap,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const savedPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const [positionsTick, setPositionsTick] = useState(0);
  const [dragTick, setDragTick] = useState(0);

  const [onlyUnlabeled, setOnlyUnlabeled] = useState(false);
  const [includeNeighbors, setIncludeNeighbors] = useState(true);
  const [includeUncreated, setIncludeUncreated] = useState(true);
  const [onlyLinked, setOnlyLinked] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(activeFileId);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, scale: 1 });
  const [initializedFit, setInitializedFit] = useState(false);

  const dragStateRef = useRef<{
    type: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    startOriginX: number;
    startOriginY: number;
    moved: boolean;
  } | null>(null);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);

  const graph = useMemo(
    () =>
      buildMindmapGraph(
        workspaceNodes,
        {
          selectedLabels,
          onlyUnlabeled,
          includeNeighbors,
          includeUncreated,
          onlyLinked,
        },
        savedPositionsRef.current
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      workspaceNodes,
      selectedLabels,
      onlyUnlabeled,
      includeNeighbors,
      includeUncreated,
      onlyLinked,
      positionsTick,
    ]
  );

  // Store computed positions so dragging or toggling filters feels continuous
  const livePositionsMap = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    for (const node of graph.nodes) {
      const saved = savedPositionsRef.current.get(node.id);
      if (saved) {
        map.set(node.id, saved);
      } else {
        savedPositionsRef.current.set(node.id, { x: node.x, y: node.y });
        map.set(node.id, { x: node.x, y: node.y });
      }
    }
    return map;
  }, [graph.nodes]);

  const positionedNodes = useMemo(
    () =>
      graph.nodes.map((n) => {
        const pos = savedPositionsRef.current.get(n.id) ?? { x: n.x, y: n.y };
        return { ...n, x: pos.x, y: pos.y };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph.nodes, livePositionsMap, dragTick]
  );

  // Maintain valid selectedNodeId when filter changes
  useEffect(() => {
    if (selectedNodeId && !positionedNodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [positionedNodes, selectedNodeId]);

  const fitGraphToView = useCallback((nodesToFit: MindmapNode[]) => {
    const svg = svgRef.current;
    if (!svg || nodesToFit.length === 0) {
      setViewport({ x: 0, y: 0, scale: 1 });
      return;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodesToFit) {
      minX = Math.min(minX, n.x - 70);
      maxX = Math.max(maxX, n.x + 70);
      minY = Math.min(minY, n.y - 50);
      maxY = Math.max(maxY, n.y + 65);
    }

    const graphW = Math.max(200, maxX - minX);
    const graphH = Math.max(160, maxY - minY);
    const padding = 64;
    const scaleX = (rect.width - padding * 2) / graphW;
    const scaleY = (rect.height - padding * 2) / graphH;
    const nextScale = Math.max(0.35, Math.min(1.25, Math.min(scaleX, scaleY)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    setViewport({
      scale: nextScale,
      x: rect.width / 2 - centerX * nextScale,
      y: rect.height / 2 - centerY * nextScale,
    });
  }, []);

  useEffect(() => {
    if (!initializedFit && positionedNodes.length > 0) {
      fitGraphToView(positionedNodes);
      setInitializedFit(true);
    }
  }, [initializedFit, positionedNodes, fitGraphToView]);

  const handleResetLayout = useCallback(() => {
    savedPositionsRef.current.clear();
    const fresh = buildMindmapGraph(workspaceNodes, {
      selectedLabels,
      onlyUnlabeled,
      includeNeighbors,
      includeUncreated,
      onlyLinked,
    });
    for (const n of fresh.nodes) {
      savedPositionsRef.current.set(n.id, { x: n.x, y: n.y });
    }
    setPositionsTick((t) => t + 1);
    setDragTick((t) => t + 1);
    window.requestAnimationFrame(() => fitGraphToView(fresh.nodes));
  }, [
    workspaceNodes,
    selectedLabels,
    onlyUnlabeled,
    includeNeighbors,
    includeUncreated,
    onlyLinked,
    fitGraphToView,
  ]);

  const zoomAroundCenter = useCallback((factor: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;

    setViewport((prev) => {
      const nextScale = Math.max(0.25, Math.min(2.5, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 0.91;

    setViewport((prev) => {
      const nextScale = Math.max(0.25, Math.min(2.5, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: px - (px - prev.x) * ratio,
        y: py - (py - prev.y) * ratio,
      };
    });
  }, []);

  const handleBackgroundPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragStateRef.current = {
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startOriginX: viewport.x,
      startOriginY: viewport.y,
      moved: false,
    };
    setIsDraggingCanvas(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, node: MindmapNode) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    dragStateRef.current = {
      type: 'node',
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startOriginX: node.x,
      startOriginY: node.y,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.hypot(dx, dy) > 4) {
      drag.moved = true;
    }

    if (drag.type === 'pan') {
      setViewport((prev) => ({
        ...prev,
        x: drag.startOriginX + dx,
        y: drag.startOriginY + dy,
      }));
    } else if (drag.type === 'node' && drag.nodeId) {
      const worldX = drag.startOriginX + dx / viewport.scale;
      const worldY = drag.startOriginY + dy / viewport.scale;
      savedPositionsRef.current.set(drag.nodeId, { x: worldX, y: worldY });
      setDragTick((t) => t + 1);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;
    setIsDraggingCanvas(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }

    if (!drag.moved) {
      if (drag.type === 'node' && drag.nodeId) {
        setSelectedNodeId(drag.nodeId);
      } else if (drag.type === 'pan') {
        setSelectedNodeId(null);
      }
    }
  };

  const toggleLabel = (label: string) => {
    setOnlyUnlabeled(false);
    const lower = label.toLowerCase();
    if (selectedLabels.some((l) => l.toLowerCase() === lower)) {
      onChangeSelectedLabels(selectedLabels.filter((l) => l.toLowerCase() !== lower));
    } else {
      onChangeSelectedLabels([...selectedLabels, label]);
    }
  };

  const clearAllFilters = () => {
    onChangeSelectedLabels([]);
    setOnlyUnlabeled(false);
    setOnlyLinked(false);
    setSearchQuery('');
  };

  const focusNodeInViewport = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      const pos = savedPositionsRef.current.get(nodeId);
      const svg = svgRef.current;
      if (!pos || !svg) return;
      const rect = svg.getBoundingClientRect();
      setViewport((prev) => ({
        ...prev,
        x: rect.width / 2 - pos.x * prev.scale,
        y: rect.height / 2 - pos.y * prev.scale,
      }));
    },
    []
  );

  // Build adjacency & lookup maps for fast highlight rendering and inspector drawer
  const nodeMap = useMemo(() => {
    const m = new Map<string, MindmapNode>();
    positionedNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [positionedNodes]);

  const focusId = hoveredNodeId ?? selectedNodeId;
  const connectedSet = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>([focusId]);
    for (const e of graph.edges) {
      if (e.sourceId === focusId) set.add(e.targetId);
      if (e.targetId === focusId) set.add(e.sourceId);
    }
    return set;
  }, [focusId, graph.edges]);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const searchMatchedIds = useMemo(() => {
    if (!normalizedSearch) return null;
    const set = new Set<string>();
    for (const n of positionedNodes) {
      if (
        n.title.toLowerCase().includes(normalizedSearch) ||
        n.fileName.toLowerCase().includes(normalizedSearch) ||
        (n.folder ?? '').toLowerCase().includes(normalizedSearch) ||
        n.labels.some((l) => l.toLowerCase().includes(normalizedSearch))
      ) {
        set.add(n.id);
      }
    }
    return set;
  }, [normalizedSearch, positionedNodes]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;

  const selectedIncoming = useMemo(() => {
    if (!selectedNode) return [];
    return graph.edges
      .filter((e) => e.targetId === selectedNode.id)
      .map((e) => nodeMap.get(e.sourceId))
      .filter((n): n is MindmapNode => Boolean(n));
  }, [selectedNode, graph.edges, nodeMap]);

  const selectedOutgoing = useMemo(() => {
    if (!selectedNode) return [];
    return graph.edges
      .filter((e) => e.sourceId === selectedNode.id)
      .map((e) => nodeMap.get(e.targetId))
      .filter((n): n is MindmapNode => Boolean(n));
  }, [selectedNode, graph.edges, nodeMap]);

  const hasActiveFilter =
    selectedLabels.length > 0 || onlyUnlabeled || onlyLinked || Boolean(normalizedSearch);

  const renderEdgePath = (edge: MindmapEdge) => {
    const source = nodeMap.get(edge.sourceId);
    const target = nodeMap.get(edge.targetId);
    if (!source || !target) return null;

    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return null;

    const rSrc = getNodeRadius(source) + 2;
    const rDst = getNodeRadius(target) + 7;
    if (dist <= rSrc + rDst) return null;

    const ux = dx / dist;
    const uy = dy / dist;

    if (!edge.mutual) {
      const x1 = source.x + ux * rSrc;
      const y1 = source.y + uy * rSrc;
      const x2 = target.x - ux * rDst;
      const y2 = target.y - uy * rDst;
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }

    // Offset mutual links orthogonally so both directions remain visible
    const nx = -uy;
    const ny = ux;
    const curveOffset = 18;
    const mx = (source.x + target.x) / 2 + nx * curveOffset;
    const my = (source.y + target.y) / 2 + ny * curveOffset;

    const sDx = mx - source.x;
    const sDy = my - source.y;
    const sLen = Math.max(1, Math.hypot(sDx, sDy));
    const x1 = source.x + (sDx / sLen) * rSrc;
    const y1 = source.y + (sDy / sLen) * rSrc;

    const tDx = target.x - mx;
    const tDy = target.y - my;
    const tLen = Math.max(1, Math.hypot(tDx, tDy));
    const x2 = target.x - (tDx / tLen) * rDst;
    const y2 = target.y - (tDy / tLen) * rDst;

    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-white dark:bg-[#272727] select-none">
      {/* Top Mindmap Controls Bar */}
      <div className="bg-white dark:bg-[#272727] border-b border-black/[0.07] dark:border-white/[0.07] shrink-0">
        {/* Row 1: Title, Stats, Search, Canvas Options & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-black/[0.05] dark:border-white/[0.05]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onCloseMindmap}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium text-[#333333] dark:text-[#DCDCDC] bg-[#F3F3F5] dark:bg-[#323235] hover:bg-[#E7E7EB] dark:hover:bg-[#3D3D42] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Editor</span>
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <Network className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
              <h2 className="text-[14px] font-semibold tracking-tight text-[#1A1A1A] dark:text-[#F3F3F3] whitespace-nowrap">
                Mindmap
              </h2>
              <span className="text-[12px] text-[#6B6B6B] dark:text-[#9A9A9A] tabular-nums whitespace-nowrap">
                · {positionedNodes.length} {positionedNodes.length === 1 ? 'note' : 'notes'} ·{' '}
                {graph.edges.length} {graph.edges.length === 1 ? 'link' : 'links'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Search highlight/filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#767676] dark:text-[#8A8A8A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find note..."
                aria-label="Find note on mindmap"
                className="h-7 w-40 pl-7 pr-6 rounded-md text-[12px] bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear mindmap search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[#767676] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setOnlyLinked((prev) => !prev)}
              title="Show only notes that have at least one backlink"
              className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                onlyLinked
                  ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              Linked only
            </button>

            <button
              type="button"
              onClick={() => setIncludeUncreated((prev) => !prev)}
              title="Show unresolved [[WikiLink]] targets that do not have a file yet"
              className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                includeUncreated
                  ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                  : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              Uncreated links
            </button>

            {(selectedLabels.length > 0 || onlyUnlabeled) && (
              <button
                type="button"
                onClick={() => setIncludeNeighbors((prev) => !prev)}
                title="Include notes directly linked to the filtered notes"
                className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  includeNeighbors
                    ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                    : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
                }`}
              >
                Include neighbors
              </button>
            )}

            <div aria-hidden="true" className="w-px h-4 bg-black/[0.1] dark:bg-white/[0.1]" />

            {/* Zoom & Layout Controls */}
            <div className="flex items-center gap-0.5 rounded-md bg-[#F3F3F5] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06] p-0.5">
              <button
                type="button"
                onClick={() => zoomAroundCenter(0.84)}
                title="Zoom out"
                aria-label="Zoom out"
                className="w-6 h-6 flex items-center justify-center rounded text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-[#5C5C5C] dark:text-[#A8A8A8] min-w-[40px] text-center">
                {Math.round(viewport.scale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => zoomAroundCenter(1.18)}
                title="Zoom in"
                aria-label="Zoom in"
                className="w-6 h-6 flex items-center justify-center rounded text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => fitGraphToView(positionedNodes)}
              title="Fit mindmap to screen"
              className="flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Fit</span>
            </button>

            <button
              type="button"
              onClick={handleResetLayout}
              title="Re-arrange node positions"
              className="flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Re-layout</span>
            </button>
          </div>
        </div>

        {/* Row 2: Label Filter Strip */}
        <div className="flex items-center gap-1.5 px-4 py-1.5 overflow-x-auto no-scrollbar bg-[#FAFAFC] dark:bg-[#242426]">
          <span className="flex items-center gap-1 text-[11.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A] pr-1 shrink-0">
            <Tag className="w-3.5 h-3.5" />
            <span>Filter by label</span>
          </span>

          <button
            type="button"
            onClick={() => {
              onChangeSelectedLabels([]);
              setOnlyUnlabeled(false);
            }}
            className={`h-6 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
              selectedLabels.length === 0 && !onlyUnlabeled
                ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]'
                : 'text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
            }`}
          >
            All ({graph.totalFilesCount})
          </button>

          {graph.allLabels.map((item) => {
            const isSelected = selectedLabels.some(
              (l) => l.toLowerCase() === item.label.toLowerCase()
            );
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => toggleLabel(item.label)}
                className={`h-6 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  isSelected
                    ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]'
                    : 'bg-white dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC] hover:border-[#0067C0]/45 dark:hover:border-[#60CDFF]/45'
                }`}
              >
                {item.label} · {item.count}
              </button>
            );
          })}

          {graph.unlabeledCount > 0 && graph.allLabels.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onChangeSelectedLabels([]);
                setOnlyUnlabeled((prev) => !prev);
              }}
              className={`h-6 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                onlyUnlabeled
                  ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]'
                  : 'text-[#6B6B6B] dark:text-[#9A9A9A] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              Unlabeled · {graph.unlabeledCount}
            </button>
          )}

          {graph.allLabels.length === 0 && (
            <span className="text-[11.5px] text-[#767676] dark:text-[#8A8A8A] pl-1 whitespace-nowrap">
              Add labels to notes to filter the mindmap by label
            </span>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="ml-auto h-6 px-2 rounded-md text-[11.5px] font-medium text-[#0067C0] dark:text-[#60CDFF] hover:bg-[#0067C0]/10 dark:hover:bg-[#60CDFF]/12 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Main Graph Viewport + Optional Node Inspector */}
      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 relative mindmap-grid-surface">
          {positionedNodes.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
              <div className="max-w-sm space-y-3">
                <h3 className="text-[16px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                  No notes match the current mindmap filter
                </h3>
                <p className="text-[13px] leading-relaxed text-[#5C5C5C] dark:text-[#A4A4A4]">
                  {onlyLinked
                    ? 'No visible notes have [[WikiLinks]] between them yet. Link notes with [[Note Name]] or turn off "Linked only".'
                    : 'Try selecting different labels or clearing your active filters.'}
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="h-8 px-4 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] cursor-pointer"
                    >
                      Show All Notes
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onCloseMindmap}
                    className="h-8 px-4 rounded-md text-[12.5px] font-medium bg-white dark:bg-[#323235] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    Back to Editor
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <svg
              ref={svgRef}
              onWheel={handleWheel}
              onPointerDown={handleBackgroundPointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              role="img"
              aria-label="Interactive backlink mindmap"
              className={`w-full h-full block touch-none ${
                isDraggingCanvas ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <defs>
                <marker
                  id="mindmap-arrow"
                  viewBox="0 0 10 10"
                  refX="7"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="currentColor" />
                </marker>
              </defs>

              <g transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.scale})`}>
                {/* Backlink Edges */}
                <g>
                  {graph.edges.map((edge) => {
                    const d = renderEdgePath(edge);
                    if (!d) return null;

                    const isHighlighted =
                      focusId && (edge.sourceId === focusId || edge.targetId === focusId);
                    const isDimmed = Boolean(focusId && !isHighlighted);

                    return (
                      <path
                        key={edge.id}
                        d={d}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={isHighlighted ? 2.1 : 1.35}
                        markerEnd="url(#mindmap-arrow)"
                        className={`transition-opacity duration-150 ${
                          isHighlighted
                            ? 'text-[#0067C0] dark:text-[#60CDFF]'
                            : isDimmed
                            ? 'text-[#9A9AA2]/25 dark:text-[#6E6E76]/25'
                            : 'text-[#8B8B94]/65 dark:text-[#8E8E98]/60'
                        }`}
                      />
                    );
                  })}
                </g>

                {/* Note Nodes */}
                <g>
                  {positionedNodes.map((node) => {
                    const r = getNodeRadius(node);
                    const isSelected = node.id === selectedNodeId;
                    const isHovered = node.id === hoveredNodeId;
                    const isActiveDoc = node.id === activeFileId;
                    const isNeighbor = connectedSet ? connectedSet.has(node.id) : true;
                    const isSearchMatch = searchMatchedIds
                      ? searchMatchedIds.has(node.id)
                      : false;

                    let opacity = 1;
                    if (focusId && !isNeighbor) {
                      opacity = 0.25;
                    } else if (searchMatchedIds && !isSearchMatch && !isSelected) {
                      opacity = 0.28;
                    }

                    const showLabelSub =
                      node.labels.length > 0 &&
                      (viewport.scale >= 0.78 || isSelected || isHovered);

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        style={{ opacity }}
                        onPointerDown={(e) => handleNodePointerDown(e, node)}
                        onPointerEnter={() => setHoveredNodeId(node.id)}
                        onPointerLeave={() =>
                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                        }
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (node.isVirtual && node.virtualTarget) {
                            onCreateAndOpenTarget(node.virtualTarget);
                          } else {
                            onOpenNote(node.id);
                          }
                        }}
                        className="cursor-pointer transition-opacity duration-150"
                      >
                        {/* Active / Selected Halo */}
                        {(isSelected || isActiveDoc || isSearchMatch) && (
                          <circle
                            r={r + 5}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={isSelected ? 2 : 1.5}
                            className="text-[#0067C0]/60 dark:text-[#60CDFF]/65"
                          />
                        )}

                        {/* Main Node Circle */}
                        <circle
                          r={r}
                          strokeWidth={node.isVirtual ? 1.5 : 1.75}
                          strokeDasharray={node.isVirtual ? '3 3' : undefined}
                          className={
                            node.isVirtual
                              ? 'fill-[#F5F5F7] dark:fill-[#2C2C2E] stroke-[#8A8A8A] dark:stroke-[#8E8E96]'
                              : isSelected || isHovered || isSearchMatch
                              ? 'fill-[#0067C0] dark:fill-[#60CDFF] stroke-white dark:stroke-[#1E1E20]'
                              : node.isFilterMatch
                              ? 'fill-[#FFFFFF] dark:fill-[#333338] stroke-[#0067C0] dark:stroke-[#60CDFF]'
                              : 'fill-[#F3F3F5] dark:fill-[#2B2B2E] stroke-[#76767E] dark:stroke-[#8A8A94]'
                          }
                        />

                        {/* Note Title */}
                        <text
                          y={r + 16}
                          textAnchor="middle"
                          className="mindmap-node-label text-[12px] font-medium fill-[#1A1A1A] dark:fill-[#F3F3F3] pointer-events-none"
                        >
                          {node.title.length > 26
                            ? `${node.title.slice(0, 24)}...`
                            : node.title}
                        </text>

                        {/* Optional Unboxed Labels Subtitle */}
                        {showLabelSub && (
                          <text
                            y={r + 30}
                            textAnchor="middle"
                            className="mindmap-node-label text-[10px] fill-[#6B6B6B] dark:fill-[#9A9A9A] pointer-events-none"
                          >
                            {node.labels.slice(0, 3).join(' · ')}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
          )}

          {/* Quiet Legend / Usage Hint */}
          {positionedNodes.length > 0 && (
            <div className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-3 px-3 py-1.5 rounded-md bg-white/90 dark:bg-[#232325]/90 border border-black/[0.07] dark:border-white/[0.07] text-[11.5px] text-[#5C5C5C] dark:text-[#A4A4A4]">
              <span>Drag nodes to arrange</span>
              <span aria-hidden="true">·</span>
              <span>Scroll to zoom</span>
              <span aria-hidden="true">·</span>
              <span>Click to inspect · Double-click to open</span>
            </div>
          )}
        </div>

        {/* Selected Node Details Inspector */}
        {selectedNode && (
          <aside className="w-72 shrink-0 border-l border-black/[0.07] dark:border-white/[0.07] bg-[#F9F9FB] dark:bg-[#222224] flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                  {selectedNode.title}
                </div>
                <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
                  {selectedNode.isVirtual
                    ? 'Not created yet'
                    : selectedNode.folder || 'Workspace root'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close node inspector"
                className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* Primary Action */}
              <button
                type="button"
                onClick={() => {
                  if (selectedNode.isVirtual && selectedNode.virtualTarget) {
                    onCreateAndOpenTarget(selectedNode.virtualTarget);
                  } else {
                    onOpenNote(selectedNode.id);
                  }
                }}
                className="w-full flex items-center justify-center gap-2 h-8 px-3 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors cursor-pointer"
              >
                {selectedNode.isVirtual ? (
                  <>
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Create & Open Note</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5" />
                    <span>Open in Editor</span>
                  </>
                )}
              </button>

              {/* Labels Metadata (Unboxed, zero pills) */}
              {!selectedNode.isVirtual && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                    Labels
                  </div>
                  {selectedNode.labels.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-[#333333] dark:text-[#DCDCDC]">
                      {selectedNode.labels.map((label, idx) => (
                        <React.Fragment key={label}>
                          {idx > 0 && (
                            <span aria-hidden="true" className="text-[#8A8A8A]">
                              ·
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOnlyUnlabeled(false);
                              onChangeSelectedLabels([label]);
                            }}
                            className="hover:text-[#0067C0] dark:hover:text-[#60CDFF] hover:underline cursor-pointer"
                          >
                            {label}
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                      No labels assigned
                    </p>
                  )}
                </div>
              )}

              {/* Incoming Backlinks */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                  <span className="flex items-center gap-1">
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Backlinks</span>
                  </span>
                  <span className="tabular-nums">{selectedIncoming.length}</span>
                </div>
                {selectedIncoming.length === 0 ? (
                  <p className="text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                    No incoming links in current view.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {selectedIncoming.map((src) => (
                      <div
                        key={src.id}
                        className="flex items-center justify-between gap-1 rounded-md bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] px-2.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => focusNodeInViewport(src.id)}
                          className="text-[12.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:text-[#0067C0] dark:hover:text-[#60CDFF] truncate text-left flex-1 cursor-pointer"
                          title={`Focus ${src.title} on mindmap`}
                        >
                          {src.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenNote(src.id)}
                          title={`Open ${src.fileName} in editor`}
                          aria-label={`Open ${src.fileName}`}
                          className="p-1 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-[#5C5C5C] dark:text-[#A8A8A8] cursor-pointer shrink-0"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Outgoing Links */}
              {!selectedNode.isVirtual && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-[#767676] dark:text-[#8A8A8A]">
                    <span>Outgoing Links</span>
                    <span className="tabular-nums">{selectedOutgoing.length}</span>
                  </div>
                  {selectedOutgoing.length === 0 ? (
                    <p className="text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                      No outgoing links in current view.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {selectedOutgoing.map((dst) => (
                        <div
                          key={dst.id}
                          className="flex items-center justify-between gap-1 rounded-md bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] px-2.5 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => focusNodeInViewport(dst.id)}
                            className={`text-[12.5px] truncate text-left flex-1 cursor-pointer ${
                              dst.isVirtual
                                ? 'text-[#6B6B6B] dark:text-[#A4A4A4] hover:text-[#0067C0] dark:hover:text-[#60CDFF]'
                                : 'font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:text-[#0067C0] dark:hover:text-[#60CDFF]'
                            }`}
                            title={`Focus ${dst.title} on mindmap`}
                          >
                            {dst.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (dst.isVirtual && dst.virtualTarget) {
                                onCreateAndOpenTarget(dst.virtualTarget);
                              } else {
                                onOpenNote(dst.id);
                              }
                            }}
                            title={
                              dst.isVirtual
                                ? `Create & open ${dst.fileName}`
                                : `Open ${dst.fileName} in editor`
                            }
                            aria-label={`Open ${dst.fileName}`}
                            className="p-1 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-[#5C5C5C] dark:text-[#A8A8A8] cursor-pointer shrink-0"
                          >
                            {dst.isVirtual ? (
                              <FilePlus2 className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
