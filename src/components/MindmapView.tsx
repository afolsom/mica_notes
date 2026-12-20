import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  FilePlus2,
  FileText,
  Layers,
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
  clearPersistedMindmapLayout,
  computeCollectionBounds,
  getNodeRadius,
  loadPersistedMindmapLayout,
  MindmapCollection,
  MindmapCollectionBounds,
  MindmapEdge,
  MindmapNode,
  savePersistedMindmapLayout,
} from '../utils/mindmapUtils';

interface MindmapViewProps {
  workspaceKey: string;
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

type ActiveDragState =
  | {
      type: 'pan';
      startClientX: number;
      startClientY: number;
      startOriginX: number;
      startOriginY: number;
      moved: boolean;
    }
  | {
      type: 'node';
      nodeId: string;
      startClientX: number;
      startClientY: number;
      startOriginX: number;
      startOriginY: number;
      moved: boolean;
    }
  | {
      type: 'collection';
      collectionId: string;
      memberStarts: Array<{ id: string; x: number; y: number }>;
      startClientX: number;
      startClientY: number;
      moved: boolean;
    };

function roundedTopRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): string {
  const r = Math.min(radius, width / 2, height);
  return [
    `M ${(x + r).toFixed(1)} ${y.toFixed(1)}`,
    `H ${(x + width - r).toFixed(1)}`,
    `Q ${(x + width).toFixed(1)} ${y.toFixed(1)} ${(x + width).toFixed(1)} ${(y + r).toFixed(1)}`,
    `V ${(y + height).toFixed(1)}`,
    `H ${x.toFixed(1)}`,
    `V ${(y + r).toFixed(1)}`,
    `Q ${x.toFixed(1)} ${y.toFixed(1)} ${(x + r).toFixed(1)} ${y.toFixed(1)}`,
    'Z',
  ].join(' ');
}

export const MindmapView: React.FC<MindmapViewProps> = ({
  workspaceKey,
  workspaceNodes,
  activeFileId,
  selectedLabels,
  onChangeSelectedLabels,
  onOpenNote,
  onCreateAndOpenTarget,
  onCloseMindmap,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);

  // Synchronously load saved layout for this workspace on first render so nodes open in-place with zero flash
  const initialPersistedRef = useRef<ReturnType<typeof loadPersistedMindmapLayout> | undefined>(
    undefined
  );
  if (initialPersistedRef.current === undefined) {
    initialPersistedRef.current = loadPersistedMindmapLayout(workspaceKey);
  }
  const initialPersisted = initialPersistedRef.current;

  const loadedWorkspaceKeyRef = useRef<string>(workspaceKey);
  const savedPositionsRef = useRef<Map<string, { x: number; y: number }>>(
    new Map(Object.entries(initialPersisted?.positions ?? {}))
  );
  const persistedPositionsSnapshotRef = useRef<Record<string, { x: number; y: number }>>({
    ...(initialPersisted?.positions ?? {}),
  });
  const pendingSavedViewportRef = useRef<ViewportTransform | null>(
    initialPersisted?.viewport ?? null
  );
  const hasCustomizedLayoutRef = useRef<boolean>(
    Boolean(initialPersisted && Object.keys(initialPersisted.positions).length > 0)
  );
  const persistTimerRef = useRef<number | null>(null);

  const [collectionNames, setCollectionNames] = useState<Record<string, string>>(
    () => ({ ...(initialPersisted?.collectionNames ?? {}) })
  );
  const collectionNamesRef = useRef<Record<string, string>>(collectionNames);
  collectionNamesRef.current = collectionNames;

  const [positionsTick, setPositionsTick] = useState(0);
  const [dragTick, setDragTick] = useState(0);

  const [onlyUnlabeled, setOnlyUnlabeled] = useState(false);
  const [includeNeighbors, setIncludeNeighbors] = useState(true);
  const [includeUncreated, setIncludeUncreated] = useState(true);
  const [onlyLinked, setOnlyLinked] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(activeFileId);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredCollectionId, setHoveredCollectionId] = useState<string | null>(null);
  const [collectionZOrder, setCollectionZOrder] = useState<string[]>([]);

  const [viewport, setViewport] = useState<ViewportTransform>(
    () => initialPersisted?.viewport ?? { x: 0, y: 0, scale: 1 }
  );
  const viewportRef = useRef<ViewportTransform>(viewport);
  viewportRef.current = viewport;

  const [initializedFit, setInitializedFit] = useState(false);

  const dragStateRef = useRef<ActiveDragState | null>(null);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [draggingCollectionId, setDraggingCollectionId] = useState<string | null>(null);

  // Reload saved layout if the user switches workspace/folder while Mindmap is open
  useEffect(() => {
    if (loadedWorkspaceKeyRef.current === workspaceKey) return;
    loadedWorkspaceKeyRef.current = workspaceKey;
    const loaded = loadPersistedMindmapLayout(workspaceKey);
    savedPositionsRef.current = new Map(Object.entries(loaded?.positions ?? {}));
    persistedPositionsSnapshotRef.current = { ...(loaded?.positions ?? {}) };
    pendingSavedViewportRef.current = loaded?.viewport ?? null;
    hasCustomizedLayoutRef.current = Boolean(
      loaded && Object.keys(loaded.positions).length > 0
    );
    setCollectionNames({ ...(loaded?.collectionNames ?? {}) });
    setSelectedCollectionId(null);
    setInitializedFit(false);
    setPositionsTick((t) => t + 1);
    setDragTick((t) => t + 1);
  }, [workspaceKey]);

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

  const nodeMap = useMemo(() => {
    const m = new Map<string, MindmapNode>();
    positionedNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [positionedNodes]);

  // Compute live bounding boxes for all Collections in deterministic / interaction z-order
  const renderedCollections = useMemo(() => {
    const zRank = new Map<string, number>();
    collectionZOrder.forEach((id, idx) => zRank.set(id, idx));

    const items: Array<{
      collection: MindmapCollection;
      bounds: MindmapCollectionBounds;
      title: string;
    }> = [];

    for (const col of graph.collections) {
      const bounds = computeCollectionBounds(col, nodeMap);
      if (!bounds) continue;
      items.push({
        collection: col,
        bounds,
        title: collectionNames[col.id]?.trim() || col.defaultTitle,
      });
    }

    items.sort((a, b) => {
      const aDrag = a.collection.id === draggingCollectionId ? 1 : 0;
      const bDrag = b.collection.id === draggingCollectionId ? 1 : 0;
      if (aDrag !== bDrag) return aDrag - bDrag;
      const aRank = zRank.get(a.collection.id) ?? -1;
      const bRank = zRank.get(b.collection.id) ?? -1;
      return aRank - bRank;
    });

    return items;
  }, [graph.collections, nodeMap, collectionNames, collectionZOrder, draggingCollectionId]);

  const collectionByNodeId = useMemo(() => {
    const map = new Map<string, MindmapCollection>();
    for (const col of graph.collections) {
      for (const id of col.nodeIds) {
        map.set(id, col);
      }
    }
    return map;
  }, [graph.collections]);

  const persistLayoutNow = useCallback(
    (
      overrideViewport?: ViewportTransform,
      overrideNames?: Record<string, string>
    ) => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }

      const mergedPositions: Record<string, { x: number; y: number }> = {
        ...persistedPositionsSnapshotRef.current,
      };
      savedPositionsRef.current.forEach((coord, id) => {
        if (Number.isFinite(coord.x) && Number.isFinite(coord.y)) {
          mergedPositions[id] = {
            x: Math.round(coord.x * 10) / 10,
            y: Math.round(coord.y * 10) / 10,
          };
        }
      });
      persistedPositionsSnapshotRef.current = mergedPositions;

      const vp = overrideViewport ?? viewportRef.current;
      const names = overrideNames ?? collectionNamesRef.current;

      savePersistedMindmapLayout(workspaceKey, {
        positions: mergedPositions,
        viewport: {
          x: Math.round(vp.x * 10) / 10,
          y: Math.round(vp.y * 10) / 10,
          scale: Math.round(vp.scale * 1000) / 1000,
        },
        collectionNames: names,
        updatedAt: Date.now(),
      });
    },
    [workspaceKey]
  );

  const schedulePersistLayout = useCallback(() => {
    if (!hasCustomizedLayoutRef.current) return;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      persistLayoutNow();
    }, 240);
  }, [persistLayoutNow]);

  // Flush any pending layout persistence when closing Mindmap or unloading
  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
        if (hasCustomizedLayoutRef.current) {
          persistLayoutNow();
        }
      }
    };
  }, [persistLayoutNow]);

  // Maintain valid selection when filter changes
  useEffect(() => {
    if (selectedNodeId && !positionedNodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [positionedNodes, selectedNodeId]);

  useEffect(() => {
    if (
      selectedCollectionId &&
      !graph.collections.some((c) => c.id === selectedCollectionId)
    ) {
      setSelectedCollectionId(null);
    }
  }, [graph.collections, selectedCollectionId]);

  const fitBoundsToView = useCallback(
    (bounds: { minX: number; maxX: number; minY: number; maxY: number }, maxScale = 1.25) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const graphW = Math.max(200, bounds.maxX - bounds.minX);
      const graphH = Math.max(160, bounds.maxY - bounds.minY);
      const padding = 56;
      const scaleX = (rect.width - padding * 2) / graphW;
      const scaleY = (rect.height - padding * 2) / graphH;
      const nextScale = Math.max(0.28, Math.min(maxScale, Math.min(scaleX, scaleY)));
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;

      const nextViewport: ViewportTransform = {
        scale: nextScale,
        x: rect.width / 2 - centerX * nextScale,
        y: rect.height / 2 - centerY * nextScale,
      };
      setViewport(nextViewport);
      if (hasCustomizedLayoutRef.current) {
        persistLayoutNow(nextViewport);
      }
    },
    [persistLayoutNow]
  );

  const fitGraphToView = useCallback(
    (
      nodesToFit: MindmapNode[],
      collectionsToFit: Array<{ bounds: MindmapCollectionBounds }> = []
    ) => {
      if (nodesToFit.length === 0) {
        setViewport({ x: 0, y: 0, scale: 1 });
        return;
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of nodesToFit) {
        minX = Math.min(minX, n.x - 75);
        maxX = Math.max(maxX, n.x + 75);
        minY = Math.min(minY, n.y - 52);
        maxY = Math.max(maxY, n.y + 65);
      }
      for (const item of collectionsToFit) {
        minX = Math.min(minX, item.bounds.x - 12);
        maxX = Math.max(maxX, item.bounds.x + item.bounds.width + 12);
        minY = Math.min(minY, item.bounds.y - 12);
        maxY = Math.max(maxY, item.bounds.y + item.bounds.height + 12);
      }
      fitBoundsToView({ minX, maxX, minY, maxY }, 1.2);
    },
    [fitBoundsToView]
  );

  const fitCollectionToView = useCallback(
    (collection: MindmapCollection) => {
      const bounds = computeCollectionBounds(collection, nodeMap);
      if (!bounds) return;
      fitBoundsToView(
        {
          minX: bounds.x - 24,
          maxX: bounds.x + bounds.width + 24,
          minY: bounds.y - 24,
          maxY: bounds.y + bounds.height + 24,
        },
        1.35
      );
    },
    [nodeMap, fitBoundsToView]
  );

  // Restore saved viewport if visible graph overlaps it; otherwise auto-fit cleanly
  useEffect(() => {
    if (initializedFit || positionedNodes.length === 0) return;

    const svg = svgRef.current;
    const savedVp = pendingSavedViewportRef.current;
    if (svg && savedVp && hasCustomizedLayoutRef.current) {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const anyNodeVisible = positionedNodes.some((n) => {
          const sx = n.x * savedVp.scale + savedVp.x;
          const sy = n.y * savedVp.scale + savedVp.y;
          return sx >= -120 && sx <= rect.width + 120 && sy >= -120 && sy <= rect.height + 120;
        });
        if (anyNodeVisible) {
          setViewport(savedVp);
          pendingSavedViewportRef.current = null;
          setInitializedFit(true);
          return;
        }
      }
    }

    pendingSavedViewportRef.current = null;
    fitGraphToView(positionedNodes, renderedCollections);
    setInitializedFit(true);
  }, [initializedFit, positionedNodes, renderedCollections, fitGraphToView]);

  const handleResetLayout = useCallback(() => {
    savedPositionsRef.current.clear();
    persistedPositionsSnapshotRef.current = {};
    hasCustomizedLayoutRef.current = false;
    pendingSavedViewportRef.current = null;
    if (Object.keys(collectionNamesRef.current).length > 0) {
      savePersistedMindmapLayout(workspaceKey, {
        positions: {},
        collectionNames: collectionNamesRef.current,
        updatedAt: Date.now(),
      });
    } else {
      clearPersistedMindmapLayout(workspaceKey);
    }

    const fresh = buildMindmapGraph(workspaceNodes, {
      selectedLabels,
      onlyUnlabeled,
      includeNeighbors,
      includeUncreated,
      onlyLinked,
    });
    const freshMap = new Map<string, MindmapNode>();
    for (const n of fresh.nodes) {
      savedPositionsRef.current.set(n.id, { x: n.x, y: n.y });
      freshMap.set(n.id, n);
    }
    const freshCollectionBounds = fresh.collections
      .map((c) => computeCollectionBounds(c, freshMap))
      .filter((b): b is MindmapCollectionBounds => Boolean(b))
      .map((bounds) => ({ bounds }));

    setPositionsTick((t) => t + 1);
    setDragTick((t) => t + 1);
    window.requestAnimationFrame(() => fitGraphToView(fresh.nodes, freshCollectionBounds));
  }, [
    workspaceKey,
    workspaceNodes,
    selectedLabels,
    onlyUnlabeled,
    includeNeighbors,
    includeUncreated,
    onlyLinked,
    fitGraphToView,
  ]);

  const zoomAroundCenter = useCallback(
    (factor: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;

      setViewport((prev) => {
        const nextScale = Math.max(0.22, Math.min(2.5, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: cx - (cx - prev.x) * ratio,
          y: cy - (cy - prev.y) * ratio,
        };
      });
      schedulePersistLayout();
    },
    [schedulePersistLayout]
  );

  // Smooth non-passive wheel zoom with gentle delta clamping
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      let deltaY = e.deltaY;
      if (e.deltaMode === 1) deltaY *= 24;
      else if (e.deltaMode === 2) deltaY *= 240;

      const clamped = Math.max(-90, Math.min(90, deltaY));
      const factor = Math.exp(-clamped * 0.0016);

      setViewport((prev) => {
        const nextScale = Math.max(0.22, Math.min(2.5, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: px - (px - prev.x) * ratio,
          y: py - (py - prev.y) * ratio,
        };
      });
      schedulePersistLayout();
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      svg.removeEventListener('wheel', onWheel);
    };
  }, [positionedNodes.length, schedulePersistLayout]);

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

  const handleCollectionPointerDown = (
    e: React.PointerEvent<SVGGElement>,
    collection: MindmapCollection
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;

    const memberStarts: Array<{ id: string; x: number; y: number }> = [];
    for (const id of collection.nodeIds) {
      const pos = savedPositionsRef.current.get(id) ?? nodeMap.get(id);
      if (pos) {
        memberStarts.push({ id, x: pos.x, y: pos.y });
      }
    }

    setCollectionZOrder((prev) => [...prev.filter((id) => id !== collection.id), collection.id]);
    setDraggingCollectionId(collection.id);

    dragStateRef.current = {
      type: 'collection',
      collectionId: collection.id,
      memberStarts,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, node: MindmapNode) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    setDraggingNodeId(node.id);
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
    } else if (drag.type === 'node') {
      const scale = viewportRef.current.scale;
      const worldX = drag.startOriginX + dx / scale;
      const worldY = drag.startOriginY + dy / scale;
      savedPositionsRef.current.set(drag.nodeId, { x: worldX, y: worldY });
      setDragTick((t) => t + 1);
    } else if (drag.type === 'collection') {
      const scale = viewportRef.current.scale;
      const worldDx = dx / scale;
      const worldDy = dy / scale;
      for (const m of drag.memberStarts) {
        savedPositionsRef.current.set(m.id, {
          x: m.x + worldDx,
          y: m.y + worldDy,
        });
      }
      setDragTick((t) => t + 1);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;
    setIsDraggingCanvas(false);
    setDraggingNodeId(null);
    setDraggingCollectionId(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }

    if (drag.moved) {
      if (drag.type === 'node' || drag.type === 'collection') {
        hasCustomizedLayoutRef.current = true;
        persistLayoutNow();
      } else if (drag.type === 'pan' && hasCustomizedLayoutRef.current) {
        schedulePersistLayout();
      }
      return;
    }

    if (drag.type === 'node') {
      setSelectedCollectionId(null);
      setSelectedNodeId(drag.nodeId);
    } else if (drag.type === 'collection') {
      setSelectedNodeId(null);
      setSelectedCollectionId(drag.collectionId);
    } else if (drag.type === 'pan') {
      setSelectedNodeId(null);
      setSelectedCollectionId(null);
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
      setSelectedCollectionId(null);
      setSelectedNodeId(nodeId);
      const pos = savedPositionsRef.current.get(nodeId);
      const svg = svgRef.current;
      if (!pos || !svg) return;
      const rect = svg.getBoundingClientRect();
      const nextViewport: ViewportTransform = {
        ...viewportRef.current,
        x: rect.width / 2 - pos.x * viewportRef.current.scale,
        y: rect.height / 2 - pos.y * viewportRef.current.scale,
      };
      setViewport(nextViewport);
      if (hasCustomizedLayoutRef.current) {
        persistLayoutNow(nextViewport);
      }
    },
    [persistLayoutNow]
  );

  const handleRenameCollection = useCallback(
    (collectionId: string, nextValue: string) => {
      setCollectionNames((prev) => {
        const updated = { ...prev };
        if (nextValue.trim()) {
          updated[collectionId] = nextValue;
        } else {
          delete updated[collectionId];
        }
        hasCustomizedLayoutRef.current = true;
        persistLayoutNow(undefined, updated);
        return updated;
      });
    },
    [persistLayoutNow]
  );

  // Highlight / focus logic for individual nodes and Collections
  const focusId = hoveredNodeId ?? selectedNodeId;
  const activeCollectionFocusId = focusId
    ? null
    : draggingCollectionId ?? hoveredCollectionId ?? selectedCollectionId;

  const connectedSet = useMemo(() => {
    if (focusId) {
      const set = new Set<string>([focusId]);
      for (const e of graph.edges) {
        if (e.sourceId === focusId) set.add(e.targetId);
        if (e.targetId === focusId) set.add(e.sourceId);
      }
      return set;
    }
    if (activeCollectionFocusId) {
      const col = graph.collections.find((c) => c.id === activeCollectionFocusId);
      if (col) return new Set<string>(col.nodeIds);
    }
    return null;
  }, [focusId, activeCollectionFocusId, graph.edges, graph.collections]);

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
  const selectedNodeCollection = selectedNode
    ? collectionByNodeId.get(selectedNode.id) ?? null
    : null;

  const selectedCollection = selectedCollectionId
    ? graph.collections.find((c) => c.id === selectedCollectionId) ?? null
    : null;

  const selectedCollectionMembers = useMemo(() => {
    if (!selectedCollection) return [];
    return selectedCollection.nodeIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is MindmapNode => Boolean(n))
      .sort((a, b) => {
        if (b.degree !== a.degree) return b.degree - a.degree;
        return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
      });
  }, [selectedCollection, nodeMap]);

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
                {graph.collections.length > 0 && (
                  <>
                    · {graph.collections.length}{' '}
                    {graph.collections.length === 1 ? 'collection' : 'collections'}{' '}
                  </>
                )}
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
              onClick={() => fitGraphToView(positionedNodes, renderedCollections)}
              title="Fit mindmap to screen"
              className="flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Fit</span>
            </button>

            <button
              type="button"
              onClick={handleResetLayout}
              title="Reset saved positions and re-arrange collections automatically"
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

      {/* Main Graph Viewport + Optional Node/Collection Inspector */}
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
              onPointerDown={handleBackgroundPointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              role="img"
              aria-label="Interactive backlink mindmap with draggable collections"
              className={`w-full h-full block touch-none ${
                isDraggingCanvas || draggingCollectionId || draggingNodeId
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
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
                {/* Layer 1: Linked-Note Collections (draggable as a group) */}
                <g>
                  {renderedCollections.map(({ collection, bounds, title }) => {
                    const isSelectedCol = collection.id === selectedCollectionId;
                    const isDraggingCol = collection.id === draggingCollectionId;
                    const isHoveredCol = collection.id === hoveredCollectionId;
                    const isActiveCol = isSelectedCol || isDraggingCol || isHoveredCol;

                    const containsFocusedNode = connectedSet
                      ? collection.nodeIds.some((id) => connectedSet.has(id))
                      : true;
                    const containsSearchMatch = searchMatchedIds
                      ? collection.nodeIds.some((id) => searchMatchedIds.has(id))
                      : true;

                    let colOpacity = 1;
                    if (focusId && !containsFocusedNode) {
                      colOpacity = 0.3;
                    } else if (
                      activeCollectionFocusId &&
                      activeCollectionFocusId !== collection.id
                    ) {
                      colOpacity = 0.35;
                    } else if (searchMatchedIds && !containsSearchMatch && !isSelectedCol) {
                      colOpacity = 0.32;
                    }

                    const maxChars = Math.max(
                      12,
                      Math.floor((bounds.width - 104) / 6.7)
                    );
                    const displayTitle =
                      title.length > maxChars
                        ? `${title.slice(0, maxChars - 1)}…`
                        : title;

                    const colorClass =
                      collection.colorIndex > 0
                        ? `mindmap-collection-${collection.colorIndex}`
                        : '';

                    return (
                      <g
                        key={collection.id}
                        style={{ opacity: colOpacity }}
                        onPointerDown={(e) => handleCollectionPointerDown(e, collection)}
                        onPointerEnter={() => setHoveredCollectionId(collection.id)}
                        onPointerLeave={() =>
                          setHoveredCollectionId((prev) =>
                            prev === collection.id ? null : prev
                          )
                        }
                        className={`mindmap-collection ${colorClass} ${
                          isActiveCol ? 'is-active' : ''
                        } ${isDraggingCol ? 'cursor-grabbing' : 'cursor-grab'} transition-opacity duration-150`}
                      >
                        <title>
                          {title} ({collection.nodeIds.length} linked notes) · Drag to move entire collection · Click to inspect
                        </title>

                        {/* Collection Container Frame */}
                        <rect
                          x={bounds.x}
                          y={bounds.y}
                          width={bounds.width}
                          height={bounds.height}
                          rx={12}
                          ry={12}
                          strokeWidth={isDraggingCol || isSelectedCol ? 1.8 : 1.1}
                          className="mindmap-collection-frame"
                        />

                        {/* Header Bar Fill */}
                        <path
                          d={roundedTopRectPath(
                            bounds.x,
                            bounds.y,
                            bounds.width,
                            bounds.headerHeight,
                            12
                          )}
                          className="mindmap-collection-header pointer-events-none"
                        />

                        {/* Header Hairline Divider */}
                        <line
                          x1={bounds.x + 1}
                          y1={bounds.y + bounds.headerHeight}
                          x2={bounds.x + bounds.width - 1}
                          y2={bounds.y + bounds.headerHeight}
                          strokeWidth={0.9}
                          className="mindmap-collection-divider pointer-events-none"
                        />

                        {/* Subtle 6-Dot Drag Handle Grip */}
                        <g className="mindmap-collection-grip pointer-events-none">
                          <circle cx={bounds.x + 12} cy={bounds.y + 11.5} r={1.25} />
                          <circle cx={bounds.x + 16.5} cy={bounds.y + 11.5} r={1.25} />
                          <circle cx={bounds.x + 12} cy={bounds.y + 16} r={1.25} />
                          <circle cx={bounds.x + 16.5} cy={bounds.y + 16} r={1.25} />
                          <circle cx={bounds.x + 12} cy={bounds.y + 20.5} r={1.25} />
                          <circle cx={bounds.x + 16.5} cy={bounds.y + 20.5} r={1.25} />
                        </g>

                        {/* Collection Title */}
                        <text
                          x={bounds.x + 25}
                          y={bounds.y + 20.2}
                          className="mindmap-collection-title text-[11.5px] font-semibold pointer-events-none"
                        >
                          {displayTitle}
                        </text>

                        {/* Unboxed Member Count */}
                        <text
                          x={bounds.x + bounds.width - 12}
                          y={bounds.y + 20}
                          textAnchor="end"
                          className="mindmap-collection-meta text-[10.5px] font-medium tabular-nums pointer-events-none"
                        >
                          {collection.nodeIds.length} notes
                        </text>
                      </g>
                    );
                  })}
                </g>

                {/* Layer 2: Backlink Edges */}
                <g className="pointer-events-none">
                  {graph.edges.map((edge) => {
                    const d = renderEdgePath(edge);
                    if (!d) return null;

                    const isHighlightedByNode = Boolean(
                      focusId && (edge.sourceId === focusId || edge.targetId === focusId)
                    );
                    const isHighlightedByCollection = Boolean(
                      !focusId &&
                        activeCollectionFocusId &&
                        connectedSet &&
                        connectedSet.has(edge.sourceId) &&
                        connectedSet.has(edge.targetId)
                    );
                    const isHighlighted = isHighlightedByNode || isHighlightedByCollection;
                    const isDimmed = Boolean(
                      (focusId || activeCollectionFocusId) && !isHighlighted
                    );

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
                            ? 'text-[#9A9AA2]/22 dark:text-[#6E6E76]/22'
                            : 'text-[#8B8B94]/65 dark:text-[#8E8E98]/60'
                        }`}
                      />
                    );
                  })}
                </g>

                {/* Layer 3: Individual Note Nodes (draggable individually inside or outside Collections) */}
                <g>
                  {positionedNodes.map((node) => {
                    const r = getNodeRadius(node);
                    const isSelected = node.id === selectedNodeId;
                    const isHovered = node.id === hoveredNodeId;
                    const isDraggingThis = node.id === draggingNodeId;
                    const isActiveDoc = node.id === activeFileId;
                    const isNeighbor = connectedSet ? connectedSet.has(node.id) : true;
                    const isSearchMatch = searchMatchedIds
                      ? searchMatchedIds.has(node.id)
                      : false;

                    let opacity = 1;
                    if ((focusId || activeCollectionFocusId) && !isNeighbor) {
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
                        className={`${
                          isDraggingThis ? 'cursor-grabbing' : 'cursor-pointer'
                        } transition-opacity duration-150`}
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
              <span>Drag collection to move group</span>
              <span aria-hidden="true">·</span>
              <span>Drag notes individually</span>
              <span aria-hidden="true">·</span>
              <span>Layout saved automatically</span>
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

              {/* Parent Collection Link */}
              {selectedNodeCollection && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]">
                    Collection
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(null);
                      setSelectedCollectionId(selectedNodeCollection.id);
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-md bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] hover:border-[#0067C0]/45 dark:hover:border-[#60CDFF]/45 px-2.5 py-1.5 text-left transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Layers className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                      <span className="text-[12.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                        {collectionNames[selectedNodeCollection.id]?.trim() ||
                          selectedNodeCollection.defaultTitle}
                      </span>
                    </span>
                    <span className="text-[11px] tabular-nums text-[#767676] dark:text-[#8A8A8A] shrink-0">
                      {selectedNodeCollection.nodeIds.length}
                    </span>
                  </button>
                </div>
              )}

              {/* Labels Metadata (Unboxed, zero pills) */}
              {!selectedNode.isVirtual && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]">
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
                <div className="flex items-center justify-between text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]">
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
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]">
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

        {/* Selected Collection Details Inspector */}
        {!selectedNode && selectedCollection && (
          <aside className="w-72 shrink-0 border-l border-black/[0.07] dark:border-white/[0.07] bg-[#F9F9FB] dark:bg-[#222224] flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
              <div className="min-w-0 flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                    {collectionNames[selectedCollection.id]?.trim() ||
                      selectedCollection.defaultTitle}
                  </div>
                  <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] tabular-nums">
                    {selectedCollection.nodeIds.length} linked notes ·{' '}
                    {selectedCollection.edgeCount}{' '}
                    {selectedCollection.edgeCount === 1 ? 'link' : 'links'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCollectionId(null)}
                aria-label="Close collection inspector"
                className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* Editable Collection Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="collection-name-input"
                  className="block text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]"
                >
                  Collection name
                </label>
                <input
                  id="collection-name-input"
                  type="text"
                  value={collectionNames[selectedCollection.id] ?? ''}
                  onChange={(e) =>
                    handleRenameCollection(selectedCollection.id, e.target.value)
                  }
                  placeholder={selectedCollection.defaultTitle}
                  className="w-full h-8 px-2.5 rounded-md text-[12.5px] bg-white dark:bg-[#2A2A2D] border border-black/[0.09] dark:border-white/[0.09] text-[#1A1A1A] dark:text-[#F3F3F3] placeholder:text-[#8A8A8A] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
                />
              </div>

              <button
                type="button"
                onClick={() => fitCollectionToView(selectedCollection)}
                className="w-full flex items-center justify-center gap-2 h-8 px-3 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Focus Collection</span>
              </button>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#767676] dark:text-[#8A8A8A]">
                  <span>Notes in Collection</span>
                  <span className="tabular-nums">{selectedCollectionMembers.length}</span>
                </div>
                <div className="space-y-1">
                  {selectedCollectionMembers.map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-1 rounded-md bg-white dark:bg-[#2A2A2D] border border-black/[0.06] dark:border-white/[0.06] px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => focusNodeInViewport(member.id)}
                        className={`text-[12.5px] truncate text-left flex-1 cursor-pointer ${
                          member.isVirtual
                            ? 'text-[#6B6B6B] dark:text-[#A4A4A4] hover:text-[#0067C0] dark:hover:text-[#60CDFF]'
                            : 'font-medium text-[#1A1A1A] dark:text-[#F3F3F3] hover:text-[#0067C0] dark:hover:text-[#60CDFF]'
                        }`}
                        title={`Focus ${member.title} on mindmap`}
                      >
                        {member.title}
                      </button>
                      <span className="text-[10.5px] tabular-nums text-[#8A8A8A] shrink-0 pr-0.5">
                        {member.degree}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (member.isVirtual && member.virtualTarget) {
                            onCreateAndOpenTarget(member.virtualTarget);
                          } else {
                            onOpenNote(member.id);
                          }
                        }}
                        title={
                          member.isVirtual
                            ? `Create & open ${member.fileName}`
                            : `Open ${member.fileName} in editor`
                        }
                        aria-label={`Open ${member.fileName}`}
                        className="p-1 rounded hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-[#5C5C5C] dark:text-[#A8A8A8] cursor-pointer shrink-0"
                      >
                        {member.isVirtual ? (
                          <FilePlus2 className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
