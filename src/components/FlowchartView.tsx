import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Diamond,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderOpen,
  Link2,
  Link2Off,
  Maximize2,
  Minus,
  MousePointer,
  Plus,
  Redo2,
  Search,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  FlowchartAnchor,
  FlowchartArrowMode,
  FlowchartColor,
  FlowchartDocument,
  FlowchartEdge,
  FlowchartEdgeRouting,
  FlowchartNode,
  FlowchartShapeType,
} from '../types/flowchart';
import { WorkspaceNode } from '../types/notes';
import { getNoteStem } from '../utils/backlinksUtils';
import {
  CardinalSide,
  computeDraftArrowPath,
  computeEdgeGeometry,
  createId,
  findSnapTargetAtPoint,
  getDefaultShapeSize,
  getPortPoint,
  isPointInsideShape,
  parseFlowchartContent,
  Point2D,
  serializeFlowchartContent,
  SHAPE_COLOR_STYLES,
  snapToGrid,
} from '../utils/flowchartUtils';
import { isFlowchartFile, isPdfFile } from '../utils/localFs';

export interface FlowchartViewProps {
  file: WorkspaceNode;
  workspaceNodes: WorkspaceNode[];
  onChangeContent: (nextContent: string) => void;
  onOpenNote: (fileId: string) => void;
  onCreateNoteFromShape: (
    title: string,
    notes: string | undefined,
    parentFolderId: string | null
  ) => Promise<WorkspaceNode | null>;
  compact?: boolean;
  isActivePane?: boolean;
}

interface ViewportTransform {
  x: number;
  y: number;
  scale: number;
}

type ToolMode = 'select' | 'connect';

type DragOperation =
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      startViewX: number;
      startViewY: number;
      moved: boolean;
    }
  | {
      kind: 'move-node';
      nodeId: string;
      startClientX: number;
      startClientY: number;
      startNodeX: number;
      startNodeY: number;
      moved: boolean;
      snapshotBefore: FlowchartDocument;
    }
  | {
      kind: 'resize-node';
      nodeId: string;
      handle: 'se' | 'ne' | 'sw' | 'nw';
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      startW: number;
      startH: number;
      moved: boolean;
      snapshotBefore: FlowchartDocument;
    }
  | {
      kind: 'draw-arrow';
      fromNodeId: string;
      fromSide: CardinalSide;
      fromAnchor: FlowchartAnchor;
      startPoint: Point2D;
      cursorWorld: Point2D;
      snapTarget: ReturnType<typeof findSnapTargetAtPoint>;
    }
  | {
      kind: 'reconnect-edge';
      edgeId: string;
      end: 'from' | 'to';
      fixedPoint: Point2D;
      fixedSide: CardinalSide;
      cursorWorld: Point2D;
      snapTarget: ReturnType<typeof findSnapTargetAtPoint>;
      snapshotBefore: FlowchartDocument;
    };

const CARDINAL_SIDES: CardinalSide[] = ['top', 'right', 'bottom', 'left'];

const SHAPE_OPTIONS: Array<{ type: FlowchartShapeType; label: string }> = [
  { type: 'rectangle', label: 'Box' },
  { type: 'decision', label: 'Decision' },
  { type: 'pill', label: 'Start / End' },
  { type: 'note', label: 'Note Card' },
];

const COLOR_KEYS: FlowchartColor[] = ['neutral', 'blue', 'emerald', 'amber', 'rose', 'violet'];

const MIN_ARROW_SPAWN_DISTANCE = 24;

function computeSpawnedNodePlacement(
  sourceNode: FlowchartNode,
  startPoint: Point2D,
  cursorWorld: Point2D,
  snapEnabled: boolean
): { x: number; y: number; width: number; height: number; toSide: CardinalSide } | null {
  const dx = cursorWorld.x - startPoint.x;
  const dy = cursorWorld.y - startPoint.y;
  if (Math.hypot(dx, dy) < MIN_ARROW_SPAWN_DISTANCE) return null;
  if (isPointInsideShape(cursorWorld, sourceNode, 4)) return null;

  const width = sourceNode.width;
  const height = sourceNode.height;

  let toSide: CardinalSide;
  let rawX: number;
  let rawY: number;

  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx >= 0) {
      toSide = 'left';
      rawX = cursorWorld.x;
      rawY = cursorWorld.y - height / 2;
    } else {
      toSide = 'right';
      rawX = cursorWorld.x - width;
      rawY = cursorWorld.y - height / 2;
    }
  } else if (dy >= 0) {
    toSide = 'top';
    rawX = cursorWorld.x - width / 2;
    rawY = cursorWorld.y;
  } else {
    toSide = 'bottom';
    rawX = cursorWorld.x - width / 2;
    rawY = cursorWorld.y - height;
  }

  return {
    x: snapEnabled ? snapToGrid(rawX) : rawX,
    y: snapEnabled ? snapToGrid(rawY) : rawY,
    width,
    height,
    toSide,
  };
}

export const FlowchartView: React.FC<FlowchartViewProps> = ({
  file,
  workspaceNodes,
  onChangeContent,
  onOpenNote,
  onCreateNoteFromShape,
  compact = false,
  isActivePane = true,
}) => {
  const svgUid = useId().replace(/:/g, '');
  const dotGridId = `flowchart-dot-grid-${svgUid}`;
  const arrowEndId = `flow-arrow-end-${svgUid}`;
  const arrowStartId = `flow-arrow-start-${svgUid}`;

  const activeDoc = useMemo(
    () => parseFlowchartContent(file.content, file.id, file.name),
    [file.content, file.id, file.name]
  );

  const onUpdateDocument = useCallback(
    (nextDoc: FlowchartDocument) => {
      onChangeContent(serializeFlowchartContent(nextDoc));
    },
    [onChangeContent]
  );

  const svgRef = useRef<SVGSVGElement>(null);
  const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, scale: 1 });
  const [initializedFitDocId, setInitializedFitDocId] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [snapToGridEnabled, setSnapToGridEnabled] = useState<boolean>(true);

  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editingTextDraft, setEditingTextDraft] = useState<string>('');
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [editingEdgeDraft, setEditingEdgeDraft] = useState<string>('');

  const [showNotePicker, setShowNotePicker] = useState<'add-to-canvas' | 'link-selected' | null>(
    null
  );
  const [notePickerQuery, setNotePickerQuery] = useState('');
  const [createFolderId, setCreateFolderId] = useState<string>('');
  const [creatingNoteForNodeId, setCreatingNoteForNodeId] = useState<string | null>(null);

  // Undo / Redo history per active session
  const [undoStack, setUndoStack] = useState<FlowchartDocument[]>([]);
  const [redoStack, setRedoStack] = useState<FlowchartDocument[]>([]);

  const dragOpRef = useRef<DragOperation | null>(null);
  const [activeDragPreview, setActiveDragPreview] = useState<{
    kind: DragOperation['kind'];
    fromNodeId?: string;
    startPoint?: Point2D;
    fromSide?: CardinalSide;
    cursorWorld?: Point2D;
    snapTarget?: ReturnType<typeof findSnapTargetAtPoint>;
    isPanning?: boolean;
  } | null>(null);

  const [externalNoteDrag, setExternalNoteDrag] = useState<{
    worldPt: Point2D;
    targetNodeId: string | null;
  } | null>(null);

  const notePickerRef = useRef<HTMLDivElement>(null);

  // Clear external drag state if drag ends anywhere outside the canvas
  useEffect(() => {
    const clearDrag = () => setExternalNoteDrag(null);
    window.addEventListener('dragend', clearDrag);
    return () => window.removeEventListener('dragend', clearDrag);
  }, []);

  // Close popovers on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (notePickerRef.current && !notePickerRef.current.contains(e.target as Node)) {
        setShowNotePicker(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  // Reset local selection when switching documents
  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setEditingNodeId(null);
    setEditingEdgeId(null);
    setUndoStack([]);
    setRedoStack([]);
  }, [activeDoc?.id]);

  const workspaceFilesMap = useMemo(() => {
    const map = new Map<string, WorkspaceNode>();
    for (const n of workspaceNodes) {
      if (n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name)) map.set(n.id, n);
    }
    return map;
  }, [workspaceNodes]);

  const workspaceFiles = useMemo(
    () =>
      workspaceNodes
        .filter((n) => n.type === 'file' && !isFlowchartFile(n.name) && !isPdfFile(n.name))
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' })),
    [workspaceNodes]
  );

  const workspaceFolders = useMemo(
    () =>
      workspaceNodes
        .filter((n) => n.type === 'folder')
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' })),
    [workspaceNodes]
  );

  const filteredNotes = useMemo(() => {
    const q = notePickerQuery.trim().toLowerCase();
    if (!q) return workspaceFiles;
    return workspaceFiles.filter(
      (f) => f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q)
    );
  }, [workspaceFiles, notePickerQuery]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, FlowchartNode>();
    activeDoc?.nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [activeDoc?.nodes]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;
  const selectedEdge = useMemo(
    () => activeDoc?.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [activeDoc?.edges, selectedEdgeId]
  );

  const commitDocChange = useCallback(
    (updater: (doc: FlowchartDocument) => FlowchartDocument, recordUndo = true) => {
      if (!activeDoc) return;
      if (recordUndo) {
        setUndoStack((prev) => [...prev.slice(-49), activeDoc]);
        setRedoStack([]);
      }
      const next = { ...updater(activeDoc), updatedAt: Date.now() };
      onUpdateDocument(next);
    },
    [activeDoc, onUpdateDocument]
  );

  const handleUndo = useCallback(() => {
    if (!activeDoc || undoStack.length === 0) return;
    const prevDoc = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, activeDoc]);
    onUpdateDocument(prevDoc);
  }, [activeDoc, undoStack, onUpdateDocument]);

  const handleRedo = useCallback(() => {
    if (!activeDoc || redoStack.length === 0) return;
    const nextDoc = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, activeDoc]);
    onUpdateDocument(nextDoc);
  }, [activeDoc, redoStack, onUpdateDocument]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      return {
        x: (clientX - rect.left - viewport.x) / viewport.scale,
        y: (clientY - rect.top - viewport.y) / viewport.scale,
      };
    },
    [viewport]
  );

  const fitCanvasToNodes = useCallback((nodes: FlowchartNode[]) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (nodes.length === 0) {
      setViewport({ x: rect.width / 2 - 200, y: rect.height / 2 - 140, scale: 1 });
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x + n.width);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y + n.height);
    }

    const pad = 72;
    const contentW = Math.max(200, maxX - minX);
    const contentH = Math.max(160, maxY - minY);
    const scaleX = (rect.width - pad * 2) / contentW;
    const scaleY = (rect.height - pad * 2) / contentH;
    const nextScale = Math.max(0.3, Math.min(1.15, Math.min(scaleX, scaleY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    setViewport({
      scale: nextScale,
      x: rect.width / 2 - cx * nextScale,
      y: rect.height / 2 - cy * nextScale,
    });
  }, []);

  useEffect(() => {
    if (!activeDoc) return;
    if (initializedFitDocId !== activeDoc.id) {
      fitCanvasToNodes(activeDoc.nodes);
      setInitializedFitDocId(activeDoc.id);
    }
  }, [activeDoc, initializedFitDocId, fitCanvasToNodes]);

  const zoomAroundCenter = useCallback((factor: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setViewport((prev) => {
      const nextScale = Math.max(0.2, Math.min(2.5, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

  const hasActiveDoc = Boolean(activeDoc);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const normalizeWheelDelta = (delta: number, deltaMode: number): number => {
      if (deltaMode === 1) return delta * 24; // DOM_DELTA_LINE
      if (deltaMode === 2) return delta * 240; // DOM_DELTA_PAGE
      return delta; // DOM_DELTA_PIXEL
    };

    const onWheel = (e: WheelEvent) => {
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement
      ) {
        return;
      }

      e.preventDefault();

      const rawDeltaY = normalizeWheelDelta(e.deltaY, e.deltaMode);
      const rawDeltaX = normalizeWheelDelta(e.deltaX, e.deltaMode);

      // Shift+wheel pans horizontally (some browsers map Shift+wheel into deltaX)
      if (e.shiftKey) {
        const panDelta = rawDeltaX !== 0 ? rawDeltaX : rawDeltaY;
        if (panDelta === 0) return;
        setViewport((prev) => ({
          ...prev,
          x: prev.x - panDelta,
        }));
        return;
      }

      if (rawDeltaY === 0) return;

      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      // Scale smoothly by normalized wheel distance so notched mice, high-resolution
      // smooth-scroll wheels, and trackpad pinch all produce gentle, consistent zoom steps.
      const clampedDelta = Math.max(-120, Math.min(120, rawDeltaY));
      const sensitivity = e.ctrlKey ? 0.004 : 0.00075;
      const factor = Math.exp(-clampedDelta * sensitivity);

      setViewport((prev) => {
        const nextScale = Math.max(0.2, Math.min(2.5, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: px - (px - prev.x) * ratio,
          y: py - (py - prev.y) * ratio,
        };
      });
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      svg.removeEventListener('wheel', onWheel);
    };
  }, [hasActiveDoc]);

  const getViewportCenterWorld = useCallback((): Point2D => {
    const svg = svgRef.current;
    if (!svg) return { x: 240, y: 180 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (rect.width / 2 - viewport.x) / viewport.scale,
      y: (rect.height / 2 - viewport.y) / viewport.scale,
    };
  }, [viewport]);

  const addShapeAt = useCallback(
    (
      shape: FlowchartShapeType,
      centerPt?: Point2D,
      opts?: {
        label?: string;
        color?: FlowchartColor;
        linkedNoteId?: string | null;
        startEditing?: boolean;
      }
    ) => {
      if (!activeDoc) return;
      const size = getDefaultShapeSize(shape);
      const baseCenter = centerPt ?? getViewportCenterWorld();
      const stagger = activeDoc.nodes.length % 5;
      const offset = centerPt ? 0 : (stagger - 2) * 20;

      const rawX = baseCenter.x - size.width / 2 + offset;
      const rawY = baseCenter.y - size.height / 2 + offset;

      const newNode: FlowchartNode = {
        id: createId('shape'),
        shape,
        x: snapToGridEnabled ? snapToGrid(rawX) : rawX,
        y: snapToGridEnabled ? snapToGrid(rawY) : rawY,
        width: size.width,
        height: size.height,
        label:
          opts?.label ??
          (shape === 'decision'
            ? 'Decision?'
            : shape === 'pill'
            ? 'Start / End'
            : shape === 'note'
            ? 'Note Block'
            : 'New Step'),
        color: opts?.color ?? (shape === 'decision' ? 'amber' : opts?.linkedNoteId ? 'blue' : 'neutral'),
        linkedNoteId: opts?.linkedNoteId ?? null,
      };

      commitDocChange((doc) => ({
        ...doc,
        nodes: [...doc.nodes, newNode],
      }));
      setSelectedNodeId(newNode.id);
      setSelectedEdgeId(null);

      if (opts?.startEditing) {
        setEditingNodeId(newNode.id);
        setEditingTextDraft(newNode.label);
      }
    },
    [activeDoc, getViewportCenterWorld, snapToGridEnabled, commitDocChange]
  );

  const deleteSelection = useCallback(() => {
    if (!activeDoc) return;
    if (selectedNodeId) {
      commitDocChange((doc) => ({
        ...doc,
        nodes: doc.nodes.filter((n) => n.id !== selectedNodeId),
        edges: doc.edges.filter(
          (e) => e.fromNodeId !== selectedNodeId && e.toNodeId !== selectedNodeId
        ),
      }));
      setSelectedNodeId(null);
    } else if (selectedEdgeId) {
      commitDocChange((doc) => ({
        ...doc,
        edges: doc.edges.filter((e) => e.id !== selectedEdgeId),
      }));
      setSelectedEdgeId(null);
    }
  }, [activeDoc, selectedNodeId, selectedEdgeId, commitDocChange]);

  const duplicateSelectedNode = useCallback(() => {
    if (!activeDoc || !selectedNode) return;
    const copy: FlowchartNode = {
      ...selectedNode,
      id: createId('shape'),
      x: selectedNode.x + 28,
      y: selectedNode.y + 28,
    };
    commitDocChange((doc) => ({
      ...doc,
      nodes: [...doc.nodes, copy],
    }));
    setSelectedNodeId(copy.id);
    setSelectedEdgeId(null);
  }, [activeDoc, selectedNode, commitDocChange]);

  // Keyboard shortcuts (scoped to active pane so side-by-side panes never conflict)
  useEffect(() => {
    if (!isActivePane) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable ||
        Boolean(target?.closest('.cm-editor'));

      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (selectedNode) {
          e.preventDefault();
          duplicateSelectedNode();
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId || selectedEdgeId) {
          e.preventDefault();
          deleteSelection();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (dragOpRef.current) {
          dragOpRef.current = null;
          setActiveDragPreview(null);
        } else if (toolMode === 'connect') {
          setToolMode('select');
        } else {
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isActivePane,
    handleUndo,
    handleRedo,
    duplicateSelectedNode,
    selectedNode,
    selectedNodeId,
    selectedEdgeId,
    deleteSelection,
    toolMode,
  ]);

  // Pointer interactions on infinite canvas
  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    dragOpRef.current = {
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewX: viewport.x,
      startViewY: viewport.y,
      moved: false,
    };
    setActiveDragPreview({ kind: 'pan', isPanning: true });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.target !== svgRef.current && (e.target as Element).getAttribute('data-bg') !== 'true') {
      return;
    }
    const worldPt = screenToWorld(e.clientX, e.clientY);
    addShapeAt('rectangle', worldPt, { label: '', startEditing: true });
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, node: FlowchartNode) => {
    e.stopPropagation();
    if (e.button !== 0 || !activeDoc) return;

    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (toolMode === 'connect') {
      // In Connect mode, dragging from anywhere on a shape draws a clinging arrow
      const snap = findSnapTargetAtPoint(worldPt, [node]);
      const side = snap?.side ?? 'right';
      const startPt = getPortPoint(node, side);
      dragOpRef.current = {
        kind: 'draw-arrow',
        fromNodeId: node.id,
        fromSide: side,
        fromAnchor: 'auto',
        startPoint: startPt,
        cursorWorld: worldPt,
        snapTarget: null,
      };
      setActiveDragPreview({
        kind: 'draw-arrow',
        fromNodeId: node.id,
        startPoint: startPt,
        fromSide: side,
        cursorWorld: worldPt,
        snapTarget: null,
      });
      svgRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    dragOpRef.current = {
      kind: 'move-node',
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startNodeX: node.x,
      startNodeY: node.y,
      moved: false,
      snapshotBefore: activeDoc,
    };
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePortPointerDown = (
    e: React.PointerEvent<SVGCircleElement>,
    node: FlowchartNode,
    side: CardinalSide
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const startPt = getPortPoint(node, side);
    const worldPt = screenToWorld(e.clientX, e.clientY);
    dragOpRef.current = {
      kind: 'draw-arrow',
      fromNodeId: node.id,
      fromSide: side,
      fromAnchor: side,
      startPoint: startPt,
      cursorWorld: worldPt,
      snapTarget: null,
    };
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    setActiveDragPreview({
      kind: 'draw-arrow',
      fromNodeId: node.id,
      startPoint: startPt,
      fromSide: side,
      cursorWorld: worldPt,
      snapTarget: null,
    });
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<SVGRectElement>,
    node: FlowchartNode,
    handle: 'se' | 'ne' | 'sw' | 'nw'
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || !activeDoc) return;
    dragOpRef.current = {
      kind: 'resize-node',
      nodeId: node.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: node.x,
      startY: node.y,
      startW: node.width,
      startH: node.height,
      moved: false,
      snapshotBefore: activeDoc,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleEdgeEndPointerDown = (
    e: React.PointerEvent<SVGCircleElement>,
    edge: FlowchartEdge,
    end: 'from' | 'to',
    geom: ReturnType<typeof computeEdgeGeometry>
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || !activeDoc) return;
    const fixedPoint = end === 'to' ? geom.start : geom.end;
    const fixedSide = end === 'to' ? geom.fromSide : geom.toSide;
    const worldPt = screenToWorld(e.clientX, e.clientY);

    dragOpRef.current = {
      kind: 'reconnect-edge',
      edgeId: edge.id,
      end,
      fixedPoint,
      fixedSide,
      cursorWorld: worldPt,
      snapTarget: null,
      snapshotBefore: activeDoc,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const op = dragOpRef.current;
    if (!op || !activeDoc) return;

    if (op.kind === 'pan') {
      const dx = e.clientX - op.startClientX;
      const dy = e.clientY - op.startClientY;
      if (Math.hypot(dx, dy) > 4) op.moved = true;
      setViewport((prev) => ({
        ...prev,
        x: op.startViewX + dx,
        y: op.startViewY + dy,
      }));
      return;
    }

    if (op.kind === 'move-node') {
      const dx = (e.clientX - op.startClientX) / viewport.scale;
      const dy = (e.clientY - op.startClientY) / viewport.scale;
      if (Math.hypot(dx, dy) > 2) op.moved = true;
      const rawX = op.startNodeX + dx;
      const rawY = op.startNodeY + dy;
      const nx = snapToGridEnabled ? snapToGrid(rawX) : rawX;
      const ny = snapToGridEnabled ? snapToGrid(rawY) : rawY;
      onUpdateDocument({
        ...activeDoc,
        nodes: activeDoc.nodes.map((n) => (n.id === op.nodeId ? { ...n, x: nx, y: ny } : n)),
        updatedAt: Date.now(),
      });
      return;
    }

    if (op.kind === 'resize-node') {
      const dx = (e.clientX - op.startClientX) / viewport.scale;
      const dy = (e.clientY - op.startClientY) / viewport.scale;
      if (Math.hypot(dx, dy) > 2) op.moved = true;
      const minW = 108;
      const minH = 52;
      let nextX = op.startX;
      let nextY = op.startY;
      let nextW = op.startW;
      let nextH = op.startH;

      if (op.handle.includes('e')) {
        nextW = Math.max(minW, op.startW + dx);
      }
      if (op.handle.includes('s')) {
        nextH = Math.max(minH, op.startH + dy);
      }
      if (op.handle.includes('w')) {
        const proposedW = Math.max(minW, op.startW - dx);
        nextX = op.startX + (op.startW - proposedW);
        nextW = proposedW;
      }
      if (op.handle.includes('n')) {
        const proposedH = Math.max(minH, op.startH - dy);
        nextY = op.startY + (op.startH - proposedH);
        nextH = proposedH;
      }

      if (snapToGridEnabled) {
        nextX = snapToGrid(nextX);
        nextY = snapToGrid(nextY);
        nextW = Math.max(minW, snapToGrid(nextW));
        nextH = Math.max(minH, snapToGrid(nextH));
      }

      onUpdateDocument({
        ...activeDoc,
        nodes: activeDoc.nodes.map((n) =>
          n.id === op.nodeId ? { ...n, x: nextX, y: nextY, width: nextW, height: nextH } : n
        ),
        updatedAt: Date.now(),
      });
      return;
    }

    if (op.kind === 'draw-arrow') {
      const worldPt = screenToWorld(e.clientX, e.clientY);
      const snap = findSnapTargetAtPoint(worldPt, activeDoc.nodes, op.fromNodeId);
      op.cursorWorld = snap ? snap.point : worldPt;
      op.snapTarget = snap;
      setActiveDragPreview({
        kind: 'draw-arrow',
        fromNodeId: op.fromNodeId,
        startPoint: op.startPoint,
        fromSide: op.fromSide,
        cursorWorld: op.cursorWorld,
        snapTarget: snap,
      });
      return;
    }

    if (op.kind === 'reconnect-edge') {
      const worldPt = screenToWorld(e.clientX, e.clientY);
      const edge = activeDoc.edges.find((ed) => ed.id === op.edgeId);
      const excludeId = edge ? (op.end === 'to' ? edge.fromNodeId : edge.toNodeId) : undefined;
      const snap = findSnapTargetAtPoint(worldPt, activeDoc.nodes, excludeId);
      op.cursorWorld = snap ? snap.point : worldPt;
      op.snapTarget = snap;
      setActiveDragPreview({
        kind: 'reconnect-edge',
        startPoint: op.fixedPoint,
        fromSide: op.fixedSide,
        cursorWorld: op.cursorWorld,
        snapTarget: snap,
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const op = dragOpRef.current;
    if (!op) return;
    dragOpRef.current = null;
    setActiveDragPreview(null);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }

    if (!activeDoc || e.type === 'pointercancel') return;

    if (op.kind === 'pan') {
      if (!op.moved) {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
      }
      return;
    }

    if ((op.kind === 'move-node' || op.kind === 'resize-node') && op.moved) {
      setUndoStack((prev) => [...prev.slice(-49), op.snapshotBefore]);
      setRedoStack([]);
      return;
    }

    if (op.kind === 'draw-arrow') {
      if (op.snapTarget) {
        const target = op.snapTarget;
        const newEdge: FlowchartEdge = {
          id: createId('edge'),
          fromNodeId: op.fromNodeId,
          toNodeId: target.nodeId,
          fromAnchor: op.fromAnchor,
          toAnchor: target.anchor,
          routing: 'curved',
          arrowMode: 'forward',
        };
        commitDocChange((doc) => ({
          ...doc,
          edges: [...doc.edges, newEdge],
        }));
        setSelectedEdgeId(newEdge.id);
        setSelectedNodeId(null);
        if (toolMode === 'connect') {
          setToolMode('select');
        }
        return;
      }

      // Released on open canvas: auto-create a new shape copying the source shape's style
      const sourceNode = nodeMap.get(op.fromNodeId);
      if (sourceNode) {
        const placement = computeSpawnedNodePlacement(
          sourceNode,
          op.startPoint,
          op.cursorWorld,
          snapToGridEnabled
        );
        if (placement) {
          const newNode: FlowchartNode = {
            id: createId('shape'),
            shape: sourceNode.shape,
            x: placement.x,
            y: placement.y,
            width: placement.width,
            height: placement.height,
            label: '',
            color: sourceNode.color,
            linkedNoteId: null,
          };
          const newEdge: FlowchartEdge = {
            id: createId('edge'),
            fromNodeId: sourceNode.id,
            toNodeId: newNode.id,
            fromAnchor: op.fromAnchor,
            toAnchor: 'auto',
            routing: 'curved',
            arrowMode: 'forward',
          };
          commitDocChange((doc) => ({
            ...doc,
            nodes: [...doc.nodes, newNode],
            edges: [...doc.edges, newEdge],
          }));
          setSelectedNodeId(newNode.id);
          setSelectedEdgeId(null);
          setEditingNodeId(newNode.id);
          setEditingTextDraft('');
          if (toolMode === 'connect') {
            setToolMode('select');
          }
        }
      }
      return;
    }

    if (op.kind === 'reconnect-edge' && op.snapTarget) {
      const target = op.snapTarget;
      setUndoStack((prev) => [...prev.slice(-49), op.snapshotBefore]);
      setRedoStack([]);
      onUpdateDocument({
        ...activeDoc,
        edges: activeDoc.edges.map((ed) => {
          if (ed.id !== op.edgeId) return ed;
          return op.end === 'to'
            ? { ...ed, toNodeId: target.nodeId, toAnchor: target.anchor }
            : { ...ed, fromNodeId: target.nodeId, fromAnchor: target.anchor };
        }),
        updatedAt: Date.now(),
      });
    }
  };

  const updateSelectedNode = useCallback(
    (patch: Partial<FlowchartNode>, recordUndo = true) => {
      if (!selectedNodeId) return;
      commitDocChange(
        (doc) => ({
          ...doc,
          nodes: doc.nodes.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n)),
        }),
        recordUndo
      );
    },
    [selectedNodeId, commitDocChange]
  );

  const updateSelectedEdge = useCallback(
    (patch: Partial<FlowchartEdge>, recordUndo = true) => {
      if (!selectedEdgeId) return;
      commitDocChange(
        (doc) => ({
          ...doc,
          edges: doc.edges.map((ed) => (ed.id === selectedEdgeId ? { ...ed, ...patch } : ed)),
        }),
        recordUndo
      );
    },
    [selectedEdgeId, commitDocChange]
  );

  const commitInlineNodeText = useCallback(() => {
    if (!editingNodeId || !activeDoc) {
      setEditingNodeId(null);
      return;
    }
    const target = activeDoc.nodes.find((n) => n.id === editingNodeId);
    const cleaned = editingTextDraft.trim() || 'Untitled Step';
    if (target && target.label !== cleaned) {
      commitDocChange((doc) => ({
        ...doc,
        nodes: doc.nodes.map((n) => (n.id === editingNodeId ? { ...n, label: cleaned } : n)),
      }));
    }
    setEditingNodeId(null);
  }, [editingNodeId, editingTextDraft, activeDoc, commitDocChange]);

  const commitInlineEdgeLabel = useCallback(() => {
    if (!editingEdgeId || !activeDoc) {
      setEditingEdgeId(null);
      return;
    }
    const trimmed = editingEdgeDraft.trim();
    commitDocChange((doc) => ({
      ...doc,
      edges: doc.edges.map((ed) =>
        ed.id === editingEdgeId ? { ...ed, label: trimmed || undefined } : ed
      ),
    }));
    setEditingEdgeId(null);
  }, [editingEdgeId, editingEdgeDraft, activeDoc, commitDocChange]);

  const handleCreateAndLinkNote = async (node: FlowchartNode) => {
    setCreatingNoteForNodeId(node.id);
    try {
      const created = await onCreateNoteFromShape(
        node.label || 'Flowchart Note',
        node.notes,
        createFolderId || null
      );
      if (created) {
        commitDocChange((doc) => ({
          ...doc,
          nodes: doc.nodes.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  linkedNoteId: created.id,
                  label: n.label.trim() ? n.label : getNoteStem(created.name),
                }
              : n
          ),
        }));
      }
    } finally {
      setCreatingNoteForNodeId(null);
    }
  };

  const findNodeAtWorldPoint = useCallback(
    (worldPt: Point2D): FlowchartNode | null => {
      if (!activeDoc) return null;
      for (let i = activeDoc.nodes.length - 1; i >= 0; i--) {
        const candidate = activeDoc.nodes[i];
        if (isPointInsideShape(worldPt, candidate, 0)) {
          return candidate;
        }
      }
      return null;
    },
    [activeDoc]
  );

  const isMarkdownNoteDrag = (e: React.DragEvent): boolean =>
    e.dataTransfer.types.includes('application/x-mica-markdown-note-id');

  const handleCanvasDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isMarkdownNoteDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();

      const worldPt = screenToWorld(e.clientX, e.clientY);
      const hitNode = findNodeAtWorldPoint(worldPt);
      e.dataTransfer.dropEffect = hitNode ? 'link' : 'copy';

      setExternalNoteDrag({
        worldPt,
        targetNodeId: hitNode?.id ?? null,
      });
    },
    [screenToWorld, findNodeAtWorldPoint]
  );

  const handleCanvasDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setExternalNoteDrag(null);
    }
  }, []);

  const handleCanvasDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isMarkdownNoteDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setExternalNoteDrag(null);

      const draggedNoteId =
        e.dataTransfer.getData('application/x-mica-markdown-note-id') ||
        e.dataTransfer.getData('application/x-mica-note-id') ||
        e.dataTransfer.getData('text/plain');
      if (!draggedNoteId) return;

      const noteFile = workspaceFilesMap.get(draggedNoteId);
      if (!noteFile) return;

      const worldPt = screenToWorld(e.clientX, e.clientY);
      const hitNode = findNodeAtWorldPoint(worldPt);

      if (hitNode) {
        // Dropped onto an existing shape: link the dragged Markdown note to that shape
        commitDocChange((doc) => ({
          ...doc,
          nodes: doc.nodes.map((n) =>
            n.id === hitNode.id
              ? {
                  ...n,
                  linkedNoteId: noteFile.id,
                  label: n.label.trim() ? n.label : getNoteStem(noteFile.name),
                }
              : n
          ),
        }));
        setSelectedNodeId(hitNode.id);
        setSelectedEdgeId(null);
      } else {
        // Dropped on empty canvas: create a new box linked to that note at the drop point
        addShapeAt('rectangle', worldPt, {
          label: getNoteStem(noteFile.name),
          linkedNoteId: noteFile.id,
          color: 'blue',
        });
      }
    },
    [workspaceFilesMap, screenToWorld, findNodeAtWorldPoint, commitDocChange, addShapeAt]
  );

  // Compute screen position of inline text editor overlay when active
  const editingNode = editingNodeId ? nodeMap.get(editingNodeId) ?? null : null;
  const editingEdgeObj = useMemo(() => {
    if (!editingEdgeId || !activeDoc) return null;
    const edge = activeDoc.edges.find((ed) => ed.id === editingEdgeId);
    if (!edge) return null;
    const s = nodeMap.get(edge.fromNodeId);
    const t = nodeMap.get(edge.toNodeId);
    if (!s || !t) return null;
    return { edge, geom: computeEdgeGeometry(s, t, edge) };
  }, [editingEdgeId, activeDoc, nodeMap]);

  if (!activeDoc) return null;

  const selectedLinkedNote =
    selectedNode?.linkedNoteId ? workspaceFilesMap.get(selectedNode.linkedNoteId) ?? null : null;

  const selectedIncomingEdges = selectedNode
    ? activeDoc.edges.filter((e) => e.toNodeId === selectedNode.id)
    : [];
  const selectedOutgoingEdges = selectedNode
    ? activeDoc.edges.filter((e) => e.fromNodeId === selectedNode.id)
    : [];

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-white dark:bg-[#272727] select-none">
      {/* Compact Single-Row Flowchart Command Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 overflow-x-auto no-scrollbar bg-[#FAFAFC] dark:bg-[#242426] border-b border-black/[0.07] dark:border-white/[0.07] shrink-0">
        <div className="flex items-center gap-1 shrink-0">
          {/* Select vs Connect Tool */}
          <div className="flex items-center p-0.5 rounded-md bg-[#ECECEF] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06] mr-1">
            <button
              type="button"
              onClick={() => setToolMode('select')}
              title="Select & move shapes"
              className={`flex items-center gap-1 h-6 px-2 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'select'
                  ? 'bg-white dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] shadow-xs'
                  : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-white'
              }`}
            >
              <MousePointer className="w-3 h-3" />
              {!compact && <span>Select</span>}
            </button>
            <button
              type="button"
              onClick={() => setToolMode((m) => (m === 'connect' ? 'select' : 'connect'))}
              title="Drag from a shape to connect or create a linked shape"
              className={`flex items-center gap-1 h-6 px-2 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'connect'
                  ? 'bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414]'
                  : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:text-[#1A1A1A] dark:hover:text-white'
              }`}
            >
              <ArrowUpRight className="w-3 h-3" />
              <span>{compact ? 'Arrow' : 'Draw Arrow'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => addShapeAt('rectangle')}
            title="Add Box shape"
            className="flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] hover:border-[#0067C0]/50 dark:hover:border-[#60CDFF]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 text-[#0067C0] dark:text-[#60CDFF]" />
            <span>Box</span>
          </button>

          <button
            type="button"
            onClick={() => addShapeAt('decision')}
            title="Add Decision diamond"
            className="flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] hover:border-[#0067C0]/50 dark:hover:border-[#60CDFF]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Diamond className="w-3.5 h-3.5 text-[#D97706] dark:text-[#F4C152]" />
            {!compact && <span>Decision</span>}
          </button>

          <button
            type="button"
            onClick={() => addShapeAt('pill')}
            title="Add Start / End pill"
            className="flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] hover:border-[#0067C0]/50 dark:hover:border-[#60CDFF]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Circle className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
            {!compact && <span>Start / End</span>}
          </button>

          <button
            type="button"
            onClick={() => addShapeAt('note')}
            title="Add Note Card shape"
            className="flex items-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2C2C2E] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] hover:border-[#0067C0]/50 dark:hover:border-[#60CDFF]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <StickyNote className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#A78BFA]" />
            {!compact && <span>Note Card</span>}
          </button>

          <div aria-hidden="true" className="w-px h-4 mx-0.5 bg-black/[0.1] dark:bg-white/[0.1] shrink-0" />

          {/* Drop Existing Note Button */}
          <button
            type="button"
            onClick={() => {
              setNotePickerQuery('');
              setShowNotePicker((p) => (p === 'add-to-canvas' ? null : 'add-to-canvas'));
            }}
            title="Add an existing Markdown note onto the canvas"
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{compact ? 'Add Note' : 'Add Existing Note'}</span>
          </button>
        </div>

        {/* Right: Undo/Redo, Snap, Zoom & Fit */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="flex items-center justify-center w-7 h-7 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="flex items-center justify-center w-7 h-7 rounded-md text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <div aria-hidden="true" className="w-px h-4 mx-0.5 bg-black/[0.1] dark:bg-white/[0.1] shrink-0" />

          <button
            type="button"
            onClick={() => setSnapToGridEnabled((prev) => !prev)}
            title="Snap shapes to grid"
            className={`h-7 px-2 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              snapToGridEnabled
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF]'
                : 'text-[#5C5C5C] dark:text-[#A4A4A4] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
            }`}
          >
            Snap
          </button>

          <div className="flex items-center gap-0.5 rounded-md bg-[#F0F0F2] dark:bg-[#1E1E20] border border-black/[0.06] dark:border-white/[0.06] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => zoomAroundCenter(0.84)}
              title="Zoom out"
              aria-label="Zoom out"
              className="w-6 h-6 flex items-center justify-center rounded text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-1 text-[11px] font-mono tabular-nums text-[#5C5C5C] dark:text-[#A8A8A8] min-w-[36px] text-center">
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
            onClick={() => fitCanvasToNodes(activeDoc.nodes)}
            title="Fit flowchart to viewport"
            className="flex items-center gap-1 h-7 px-2 rounded-md text-[11.5px] font-medium text-[#444444] dark:text-[#CCCCCC] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            {!compact && <span>Fit</span>}
          </button>
        </div>
      </div>

      {/* Note Picker Modal Popover (for Adding Existing Note OR Linking to Selected Shape) */}
      {showNotePicker && (
        <div className="relative z-40">
          <div
            ref={notePickerRef}
            className={`absolute top-2 w-80 rounded-lg bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-xl overflow-hidden ${
              showNotePicker === 'link-selected' ? 'right-4' : 'left-4'
            }`}
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-black/[0.06] dark:border-white/[0.06]">
              <span className="text-[12px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                {showNotePicker === 'add-to-canvas'
                  ? 'Add Note Box to Flowchart'
                  : 'Link Existing Note to Shape'}
              </span>
              <button
                type="button"
                onClick={() => setShowNotePicker(null)}
                className="p-0.5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-[#6B6B6B] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-2 border-b border-black/[0.06] dark:border-white/[0.06]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#767676] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  autoFocus
                  type="text"
                  value={notePickerQuery}
                  onChange={(e) => setNotePickerQuery(e.target.value)}
                  placeholder="Search notes..."
                  className="w-full h-7 pl-7 pr-2.5 text-[12px] rounded bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
                />
              </div>
            </div>
            <div className="max-h-60 overflow-y-auto py-1">
              {filteredNotes.length === 0 ? (
                <div className="px-3 py-4 text-center text-[12px] text-[#767676] dark:text-[#8A8A8A]">
                  No matching notes found
                </div>
              ) : (
                filteredNotes.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => {
                      if (showNotePicker === 'add-to-canvas') {
                        addShapeAt('note', undefined, {
                          label: getNoteStem(file.name),
                          linkedNoteId: file.id,
                          color: 'blue',
                        });
                      } else if (selectedNode) {
                        updateSelectedNode({
                          linkedNoteId: file.id,
                          label:
                            selectedNode.label === 'New Step' ||
                            selectedNode.label === 'Note Block' ||
                            selectedNode.label === 'Untitled Step'
                              ? getNoteStem(file.name)
                              : selectedNode.label,
                        });
                      }
                      setShowNotePicker(null);
                    }}
                    className="w-full flex items-start gap-2 px-3 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 mt-0.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                        {getNoteStem(file.name)}
                      </div>
                      <div className="text-[11px] text-[#767676] dark:text-[#8A8A8A] truncate">
                        {file.parentId || 'Workspace root'}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Infinite Canvas + Right Inspector */}
      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        <div
          onDragOver={handleCanvasDragOver}
          onDragLeave={handleCanvasDragLeave}
          onDrop={handleCanvasDrop}
          className="flex-1 min-w-0 min-h-0 relative bg-[#FBFBFD] dark:bg-[#202022]"
        >
          <svg
            ref={svgRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onDoubleClick={handleCanvasDoubleClick}
            role="application"
            aria-label="Infinite flowchart canvas"
            className={`w-full h-full block touch-none ${
              toolMode === 'connect'
                ? 'cursor-crosshair'
                : activeDragPreview?.isPanning
                ? 'cursor-grabbing'
                : 'cursor-default'
            }`}
          >
            <defs>
              {/* Infinite World-Locked Dot Grid Pattern */}
              <pattern
                id={dotGridId}
                width="24"
                height="24"
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.scale})`}
              >
                <circle
                  cx="12"
                  cy="12"
                  r="1.15"
                  className="fill-black/[0.14] dark:fill-white/[0.14]"
                />
              </pattern>

              {/* Arrowhead Markers */}
              <marker
                id={arrowEndId}
                viewBox="0 0 12 12"
                refX="10"
                refY="6"
                markerWidth="8"
                markerHeight="8"
                orient="auto"
              >
                <path d="M 1 1.5 L 11 6 L 1 10.5 z" fill="currentColor" />
              </marker>
              <marker
                id={arrowStartId}
                viewBox="0 0 12 12"
                refX="2"
                refY="6"
                markerWidth="8"
                markerHeight="8"
                orient="auto"
              >
                <path d="M 11 1.5 L 1 6 L 11 10.5 z" fill="currentColor" />
              </marker>
            </defs>

            {/* Infinite Pattern Background */}
            <rect
              data-bg="true"
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill={`url(#${dotGridId})`}
            />

            {/* World Space Group */}
            <g transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.scale})`}>
              {/* Clinging Edges Layer */}
              <g>
                {activeDoc.edges.map((edge) => {
                  const source = nodeMap.get(edge.fromNodeId);
                  const target = nodeMap.get(edge.toNodeId);
                  if (!source || !target) return null;

                  const geom = computeEdgeGeometry(source, target, edge);
                  const isSelected = edge.id === selectedEdgeId;

                  return (
                    <g key={edge.id} className="group">
                      {/* Wide invisible hit target for easy arrow clicking */}
                      <path
                        d={geom.path}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={16}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedEdgeId(edge.id);
                          setSelectedNodeId(null);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelectedEdgeId(edge.id);
                          setEditingEdgeId(edge.id);
                          setEditingEdgeDraft(edge.label ?? '');
                        }}
                        className="cursor-pointer"
                      />

                      {/* Visible Clinging Arrow */}
                      <path
                        d={geom.path}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={isSelected ? 2.6 : 1.9}
                        markerEnd={
                          edge.arrowMode === 'forward' || edge.arrowMode === 'both'
                            ? `url(#${arrowEndId})`
                            : undefined
                        }
                        markerStart={
                          edge.arrowMode === 'both' ? `url(#${arrowStartId})` : undefined
                        }
                        className={`pointer-events-none transition-colors ${
                          isSelected
                            ? 'text-[#0067C0] dark:text-[#60CDFF]'
                            : 'text-[#5A5A64] dark:text-[#A4A4AE] group-hover:text-[#0067C0] dark:group-hover:text-[#60CDFF]'
                        }`}
                      />

                      {/* Optional Edge Label */}
                      {edge.label && editingEdgeId !== edge.id && (
                        <g
                          transform={`translate(${geom.labelPoint.x}, ${geom.labelPoint.y})`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeId(null);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setEditingEdgeId(edge.id);
                            setEditingEdgeDraft(edge.label ?? '');
                          }}
                          className="cursor-pointer"
                        >
                          <rect
                            x={-(Math.max(34, edge.label.length * 6.8 + 14)) / 2}
                            y={-11}
                            width={Math.max(34, edge.label.length * 6.8 + 14)}
                            height={22}
                            rx={5}
                            className={`fill-white dark:fill-[#27272A] ${
                              isSelected
                                ? 'stroke-[#0067C0] dark:stroke-[#60CDFF]'
                                : 'stroke-black/[0.12] dark:stroke-white/[0.14]'
                            }`}
                            strokeWidth={1}
                          />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="text-[11px] font-medium fill-[#1A1A1A] dark:fill-[#F3F3F3]"
                          >
                            {edge.label}
                          </text>
                        </g>
                      )}

                      {/* Draggable Re-attach Endpoints when Edge Selected */}
                      {isSelected && (
                        <>
                          <circle
                            cx={geom.start.x}
                            cy={geom.start.y}
                            r={5.5}
                            onPointerDown={(e) => handleEdgeEndPointerDown(e, edge, 'from', geom)}
                            className="fill-white dark:fill-[#1E1E20] stroke-[#0067C0] dark:stroke-[#60CDFF] cursor-grab"
                            strokeWidth={2}
                          />
                          <circle
                            cx={geom.end.x}
                            cy={geom.end.y}
                            r={5.5}
                            onPointerDown={(e) => handleEdgeEndPointerDown(e, edge, 'to', geom)}
                            className="fill-white dark:fill-[#1E1E20] stroke-[#0067C0] dark:stroke-[#60CDFF] cursor-grab"
                            strokeWidth={2}
                          />
                        </>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Shapes Layer */}
              <g>
                {activeDoc.nodes.map((node) => {
                  const isSelected = node.id === selectedNodeId;
                  const isHovered = node.id === hoveredNodeId;
                  const isSnapHover = activeDragPreview?.snapTarget?.nodeId === node.id;
                  const isNoteDropTarget = externalNoteDrag?.targetNodeId === node.id;
                  const showPorts =
                    isSelected ||
                    isHovered ||
                    isSnapHover ||
                    activeDragPreview?.kind === 'draw-arrow' ||
                    activeDragPreview?.kind === 'reconnect-edge' ||
                    toolMode === 'connect';

                  const linkedFile = node.linkedNoteId
                    ? workspaceFilesMap.get(node.linkedNoteId) ?? null
                    : null;
                  const isMissingLink = Boolean(node.linkedNoteId && !linkedFile);

                  const colorStyle = SHAPE_COLOR_STYLES[node.color] ?? SHAPE_COLOR_STYLES.neutral;
                  const strokeClass =
                    isSelected || isSnapHover || isNoteDropTarget
                      ? 'stroke-[#0067C0] dark:stroke-[#60CDFF]'
                      : colorStyle.strokeClass;
                  const strokeWidth = isNoteDropTarget ? 2.6 : isSelected || isSnapHover ? 2.2 : 1.5;

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onPointerEnter={() => setHoveredNodeId(node.id)}
                      onPointerLeave={() =>
                        setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                      }
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                        setSelectedEdgeId(null);
                        setEditingNodeId(node.id);
                        setEditingTextDraft(node.label);
                      }}
                      className={toolMode === 'connect' ? 'cursor-crosshair' : 'cursor-move'}
                    >
                      {/* Outer highlight halo when dragging a Markdown note onto this shape */}
                      {isNoteDropTarget &&
                        (node.shape === 'decision' ? (
                          <polygon
                            points={`${node.width / 2},-6 ${node.width + 6},${node.height / 2} ${node.width / 2},${node.height + 6} -6,${node.height / 2}`}
                            fill="none"
                            strokeWidth={2}
                            strokeDasharray="5 4"
                            className="stroke-[#0067C0] dark:stroke-[#60CDFF] pointer-events-none"
                          />
                        ) : node.shape === 'pill' ? (
                          <rect
                            x={-5}
                            y={-5}
                            width={node.width + 10}
                            height={node.height + 10}
                            rx={(node.height + 10) / 2}
                            ry={(node.height + 10) / 2}
                            fill="none"
                            strokeWidth={2}
                            strokeDasharray="5 4"
                            className="stroke-[#0067C0] dark:stroke-[#60CDFF] pointer-events-none"
                          />
                        ) : (
                          <rect
                            x={-5}
                            y={-5}
                            width={node.width + 10}
                            height={node.height + 10}
                            rx={13}
                            ry={13}
                            fill="none"
                            strokeWidth={2}
                            strokeDasharray="5 4"
                            className="stroke-[#0067C0] dark:stroke-[#60CDFF] pointer-events-none"
                          />
                        ))}

                      {/* Shape Geometry */}
                      {node.shape === 'decision' ? (
                        <polygon
                          points={`${node.width / 2},0 ${node.width},${node.height / 2} ${node.width / 2},${node.height} 0,${node.height / 2}`}
                          strokeWidth={strokeWidth}
                          className={`${colorStyle.fillClass} ${strokeClass}`}
                        />
                      ) : node.shape === 'pill' ? (
                        <rect
                          x={0}
                          y={0}
                          width={node.width}
                          height={node.height}
                          rx={node.height / 2}
                          ry={node.height / 2}
                          strokeWidth={strokeWidth}
                          className={`${colorStyle.fillClass} ${strokeClass}`}
                        />
                      ) : (
                        <rect
                          x={0}
                          y={0}
                          width={node.width}
                          height={node.height}
                          rx={10}
                          ry={10}
                          strokeWidth={strokeWidth}
                          className={`${colorStyle.fillClass} ${strokeClass}`}
                        />
                      )}

                      {/* Subtle accent top line for Note Card shape */}
                      {node.shape === 'note' && (
                        <line
                          x1={14}
                          y1={10}
                          x2={Math.min(node.width - 14, 54)}
                          y2={10}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          className={
                            linkedFile
                              ? 'stroke-[#0067C0] dark:stroke-[#60CDFF]'
                              : 'stroke-[#8A8A94] dark:stroke-[#7A7A85]'
                          }
                        />
                      )}

                      {/* ForeignObject Text & Linked Note Label */}
                      {editingNodeId !== node.id && (
                        <foreignObject
                          x={node.shape === 'decision' ? node.width * 0.16 : 10}
                          y={node.shape === 'decision' ? node.height * 0.16 : 8}
                          width={Math.max(40, node.shape === 'decision' ? node.width * 0.68 : node.width - 20)}
                          height={Math.max(24, node.shape === 'decision' ? node.height * 0.68 : node.height - 16)}
                          className="pointer-events-none"
                        >
                          <div className="w-full h-full flex flex-col items-center justify-center text-center px-1 overflow-hidden">
                            <div className="text-[13px] font-semibold leading-snug text-[#1A1A1A] dark:text-[#F3F3F3] break-words line-clamp-3">
                              {node.label || 'Untitled Step'}
                            </div>
                            {linkedFile && (
                              <div className="mt-1 flex items-center justify-center gap-1 text-[10.5px] text-[#0067C0] dark:text-[#60CDFF] max-w-full">
                                <FileText className="w-3 h-3 shrink-0" />
                                <span className="truncate">{linkedFile.name}</span>
                              </div>
                            )}
                            {isMissingLink && (
                              <div className="mt-1 text-[10.5px] text-[#C42B1C] dark:text-[#FF99A4] truncate max-w-full">
                                Note missing
                              </div>
                            )}
                          </div>
                        </foreignObject>
                      )}

                      {/* Quick Open Note Corner Button on Linked Shapes */}
                      {linkedFile && (isSelected || isHovered) && (
                        <g
                          transform={`translate(${node.width - 24}, 6)`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenNote(linkedFile.id);
                          }}
                          className="cursor-pointer"
                        >
                          <title>{`Open ${linkedFile.name} in editor`}</title>
                          <rect
                            x={0}
                            y={0}
                            width={18}
                            height={18}
                            rx={4}
                            className="fill-white/90 dark:fill-[#1E1E20]/90 stroke-black/[0.12] dark:stroke-white/[0.15] hover:stroke-[#0067C0] dark:hover:stroke-[#60CDFF]"
                            strokeWidth={1}
                          />
                          <path
                            d="M 5.5 12.5 L 12.5 5.5 M 7.5 5.5 L 12.5 5.5 L 12.5 10.5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="text-[#0067C0] dark:text-[#60CDFF]"
                          />
                        </g>
                      )}

                      {/* Resize Handles when Selected */}
                      {isSelected && (
                        <>
                          {(
                            [
                              { id: 'nw', x: -4, y: -4, cursor: 'nwse-resize' },
                              { id: 'ne', x: node.width - 4, y: -4, cursor: 'nesw-resize' },
                              { id: 'sw', x: -4, y: node.height - 4, cursor: 'nesw-resize' },
                              { id: 'se', x: node.width - 4, y: node.height - 4, cursor: 'nwse-resize' },
                            ] as const
                          ).map((h) => (
                            <rect
                              key={h.id}
                              x={h.x}
                              y={h.y}
                              width={8}
                              height={8}
                              rx={2}
                              style={{ cursor: h.cursor }}
                              onPointerDown={(e) => handleResizePointerDown(e, node, h.id)}
                              className="fill-white dark:fill-[#1E1E20] stroke-[#0067C0] dark:stroke-[#60CDFF]"
                              strokeWidth={1.6}
                            />
                          ))}
                        </>
                      )}

                      {/* 4 Clinging Anchor Ports (Drag from any port to draw a clinging arrow!) */}
                      {showPorts &&
                        CARDINAL_SIDES.map((side) => {
                          const pt = getPortPoint(node, side);
                          const localX = pt.x - node.x;
                          const localY = pt.y - node.y;
                          const isPortSnapped =
                            activeDragPreview?.snapTarget?.nodeId === node.id &&
                            activeDragPreview?.snapTarget?.side === side;

                          return (
                            <circle
                              key={side}
                              cx={localX}
                              cy={localY}
                              r={isPortSnapped ? 7.5 : 5.5}
                              onPointerDown={(e) => handlePortPointerDown(e, node, side)}
                              className={`cursor-crosshair transition-transform ${
                                isPortSnapped
                                  ? 'fill-[#0067C0] dark:fill-[#60CDFF] stroke-white dark:stroke-[#1E1E20]'
                                  : 'fill-white dark:fill-[#202022] stroke-[#0067C0] dark:stroke-[#60CDFF] hover:fill-[#0067C0] dark:hover:fill-[#60CDFF]'
                              }`}
                              strokeWidth={2}
                            >
                              <title>Drag to connect or release on canvas to create a new shape</title>
                            </circle>
                          );
                        })}
                    </g>
                  );
                })}
              </g>

              {/* Ghost Shape Preview when dragging a new arrow onto open canvas */}
              {activeDragPreview?.kind === 'draw-arrow' &&
                !activeDragPreview.snapTarget &&
                activeDragPreview.fromNodeId &&
                activeDragPreview.startPoint &&
                activeDragPreview.cursorWorld &&
                (() => {
                  const src = nodeMap.get(activeDragPreview.fromNodeId);
                  if (!src) return null;
                  const placement = computeSpawnedNodePlacement(
                    src,
                    activeDragPreview.startPoint,
                    activeDragPreview.cursorWorld,
                    snapToGridEnabled
                  );
                  if (!placement) return null;
                  const ghostStyle = SHAPE_COLOR_STYLES[src.color] ?? SHAPE_COLOR_STYLES.neutral;
                  return (
                    <g
                      transform={`translate(${placement.x}, ${placement.y})`}
                      className="pointer-events-none opacity-65"
                    >
                      {src.shape === 'decision' ? (
                        <polygon
                          points={`${placement.width / 2},0 ${placement.width},${placement.height / 2} ${placement.width / 2},${placement.height} 0,${placement.height / 2}`}
                          strokeWidth={1.6}
                          strokeDasharray="5 4"
                          className={`${ghostStyle.fillClass} stroke-[#0067C0] dark:stroke-[#60CDFF]`}
                        />
                      ) : src.shape === 'pill' ? (
                        <rect
                          x={0}
                          y={0}
                          width={placement.width}
                          height={placement.height}
                          rx={placement.height / 2}
                          ry={placement.height / 2}
                          strokeWidth={1.6}
                          strokeDasharray="5 4"
                          className={`${ghostStyle.fillClass} stroke-[#0067C0] dark:stroke-[#60CDFF]`}
                        />
                      ) : (
                        <rect
                          x={0}
                          y={0}
                          width={placement.width}
                          height={placement.height}
                          rx={10}
                          ry={10}
                          strokeWidth={1.6}
                          strokeDasharray="5 4"
                          className={`${ghostStyle.fillClass} stroke-[#0067C0] dark:stroke-[#60CDFF]`}
                        />
                      )}
                      {src.shape === 'note' && (
                        <line
                          x1={14}
                          y1={10}
                          x2={Math.min(placement.width - 14, 54)}
                          y2={10}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          className="stroke-[#0067C0]/70 dark:stroke-[#60CDFF]/70"
                        />
                      )}
                    </g>
                  );
                })()}

              {/* Live Draft Arrow Preview while Dragging */}
              {(activeDragPreview?.kind === 'draw-arrow' ||
                activeDragPreview?.kind === 'reconnect-edge') &&
                activeDragPreview.startPoint &&
                activeDragPreview.fromSide &&
                activeDragPreview.cursorWorld && (() => {
                  let previewEnd = activeDragPreview.cursorWorld;
                  let previewEndSide = activeDragPreview.snapTarget?.side;

                  if (
                    activeDragPreview.kind === 'draw-arrow' &&
                    !activeDragPreview.snapTarget &&
                    activeDragPreview.fromNodeId
                  ) {
                    const src = nodeMap.get(activeDragPreview.fromNodeId);
                    if (src) {
                      const placement = computeSpawnedNodePlacement(
                        src,
                        activeDragPreview.startPoint,
                        activeDragPreview.cursorWorld,
                        snapToGridEnabled
                      );
                      if (placement) {
                        previewEndSide = placement.toSide;
                        previewEnd = getPortPoint(
                          {
                            ...src,
                            x: placement.x,
                            y: placement.y,
                            width: placement.width,
                            height: placement.height,
                          },
                          placement.toSide
                        );
                      }
                    }
                  }

                  return (
                    <path
                      d={computeDraftArrowPath(
                        activeDragPreview.startPoint,
                        activeDragPreview.fromSide,
                        previewEnd,
                        previewEndSide
                      )}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.2}
                      strokeDasharray={activeDragPreview.snapTarget ? undefined : '5 4'}
                      markerEnd={`url(#${arrowEndId})`}
                      className="text-[#0067C0] dark:text-[#60CDFF] pointer-events-none"
                    />
                  );
                })()}
              {/* Ghost Box Preview when dragging a Markdown note from sidebar onto empty canvas */}
              {externalNoteDrag &&
                !externalNoteDrag.targetNodeId &&
                (() => {
                  const boxSize = getDefaultShapeSize('rectangle');
                  const rawX = externalNoteDrag.worldPt.x - boxSize.width / 2;
                  const rawY = externalNoteDrag.worldPt.y - boxSize.height / 2;
                  const gx = snapToGridEnabled ? snapToGrid(rawX) : rawX;
                  const gy = snapToGridEnabled ? snapToGrid(rawY) : rawY;
                  const blueStyle = SHAPE_COLOR_STYLES.blue;
                  return (
                    <g
                      transform={`translate(${gx}, ${gy})`}
                      className="pointer-events-none opacity-80"
                    >
                      <rect
                        x={0}
                        y={0}
                        width={boxSize.width}
                        height={boxSize.height}
                        rx={10}
                        ry={10}
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        className={`${blueStyle.fillClass} stroke-[#0067C0] dark:stroke-[#60CDFF]`}
                      />
                      <foreignObject
                        x={10}
                        y={8}
                        width={boxSize.width - 20}
                        height={boxSize.height - 16}
                      >
                        <div className="w-full h-full flex items-center justify-center gap-1.5 text-[12px] font-medium text-[#0067C0] dark:text-[#60CDFF]">
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                          <span>New linked box</span>
                        </div>
                      </foreignObject>
                    </g>
                  );
                })()}
            </g>
          </svg>

          {/* Drop Target Hint Banner when dragging a Markdown note from the sidebar */}
          {externalNoteDrag && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[90%] flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0067C0] dark:bg-[#60CDFF] text-white dark:text-[#141414] text-[12px] font-medium shadow-md">
              {externalNoteDrag.targetNodeId ? (
                <>
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Drop to link note to &ldquo;
                    {nodeMap.get(externalNoteDrag.targetNodeId)?.label || 'Untitled Step'}&rdquo;
                  </span>
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Drop to create a linked note box</span>
                </>
              )}
            </div>
          )}

          {/* Empty Canvas Helper Overlay */}
          {activeDoc.nodes.length === 0 && !externalNoteDrag && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="pointer-events-auto max-w-md rounded-xl bg-white/95 dark:bg-[#27272A]/95 border border-black/[0.08] dark:border-white/[0.08] p-6 text-center shadow-sm space-y-3">
                <h3 className="text-[16px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]">
                  Start building your flowchart
                </h3>
                <p className="text-[13px] leading-relaxed text-[#5C5C5C] dark:text-[#A4A4A4]">
                  Double-click anywhere on the infinite canvas to place a shape, or drag Markdown notes from the sidebar directly onto the canvas or any shape.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => addShapeAt('rectangle', undefined, { label: 'First Step', startEditing: true })}
                    className="h-8 px-3.5 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] cursor-pointer"
                  >
                    Add First Box
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNotePickerQuery('');
                      setShowNotePicker('add-to-canvas');
                    }}
                    className="h-8 px-3.5 rounded-md text-[12.5px] font-medium bg-[#F3F3F5] dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-[#E7E7EB] dark:hover:bg-[#3C3C40] cursor-pointer"
                  >
                    Add Existing Note
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Inline Shape Text Editor Overlay */}
          {editingNode && (
            <div
              style={{
                left: viewport.x + editingNode.x * viewport.scale,
                top: viewport.y + editingNode.y * viewport.scale,
                width: editingNode.width * viewport.scale,
                height: editingNode.height * viewport.scale,
              }}
              className="absolute z-30 flex items-center justify-center p-2"
            >
              <textarea
                autoFocus
                value={editingTextDraft}
                onChange={(e) => setEditingTextDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commitInlineNodeText();
                  } else if (e.key === 'Escape') {
                    setEditingNodeId(null);
                  }
                }}
                onBlur={commitInlineNodeText}
                placeholder="Type label..."
                className="w-full h-full resize-none rounded-md bg-white/95 dark:bg-[#1E1E22]/95 border border-[#0067C0] dark:border-[#60CDFF] p-1.5 text-center text-[13px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3] outline-none shadow-md"
              />
            </div>
          )}

          {/* Inline Edge Label Editor Overlay */}
          {editingEdgeObj && (
            <div
              style={{
                left: viewport.x + editingEdgeObj.geom.labelPoint.x * viewport.scale - 72,
                top: viewport.y + editingEdgeObj.geom.labelPoint.y * viewport.scale - 14,
              }}
              className="absolute z-30 w-36"
            >
              <input
                autoFocus
                type="text"
                value={editingEdgeDraft}
                onChange={(e) => setEditingEdgeDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitInlineEdgeLabel();
                  } else if (e.key === 'Escape') {
                    setEditingEdgeId(null);
                  }
                }}
                onBlur={commitInlineEdgeLabel}
                placeholder="Arrow label..."
                className="w-full h-7 px-2 text-center text-[12px] rounded-md bg-white dark:bg-[#1E1E22] border border-[#0067C0] dark:border-[#60CDFF] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none shadow-md"
              />
            </div>
          )}

          {/* Quiet Floating Legend (shown in full single-pane view) */}
          {!compact && (
            <div className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-2.5 px-3 py-1.5 rounded-md bg-white/90 dark:bg-[#232325]/90 border border-black/[0.07] dark:border-white/[0.07] text-[11.5px] text-[#5C5C5C] dark:text-[#A4A4A4]">
              <span>Drag canvas to pan</span>
              <span aria-hidden="true">·</span>
              <span>Scroll to zoom</span>
              <span aria-hidden="true">·</span>
              <span>Drag edge dots to connect or create a shape</span>
            </div>
          )}
        </div>

        {/* Right-Side Inspector for Selected Shape or Arrow (overlay in compact split panes so canvas keeps full space) */}
        {(selectedNode || selectedEdge) && (
          <aside
            className={`${
              compact
                ? 'absolute right-0 top-0 bottom-0 z-30 w-72 max-w-[85%] shadow-xl'
                : 'w-80 shrink-0'
            } border-l border-black/[0.07] dark:border-white/[0.07] bg-[#F9F9FB] dark:bg-[#222224] flex flex-col min-h-0`}
          >
            {selectedNode ? (
              <>
                <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                      Shape Properties
                    </div>
                    <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
                      {selectedLinkedNote
                        ? `Linked · ${selectedLinkedNote.name}`
                        : 'Text shape'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    aria-label="Close shape inspector"
                    className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                  {/* Label Input */}
                  <div className="space-y-1.5">
                    <label className="block text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Shape Text
                    </label>
                    <textarea
                      rows={2}
                      value={selectedNode.label}
                      onChange={(e) => updateSelectedNode({ label: e.target.value }, false)}
                      placeholder="Label shown inside shape..."
                      className="w-full px-2.5 py-1.5 rounded-md text-[13px] bg-white dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF] resize-none"
                    />
                  </div>

                  {/* Linked Note Section (All 3 modes supported directly!) */}
                  <div className="space-y-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Note Connection
                    </div>

                    {selectedLinkedNote ? (
                      <div className="rounded-lg bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] p-3 space-y-2.5">
                        <div className="flex items-start gap-2">
                          <FileText className="w-4 h-4 mt-0.5 text-[#0067C0] dark:text-[#60CDFF] shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                              {selectedLinkedNote.name}
                            </div>
                            <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
                              {selectedLinkedNote.parentId || 'Workspace root'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenNote(selectedLinkedNote.id)}
                            className="flex-1 flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] whitespace-nowrap cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open Note</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNotePickerQuery('');
                              setShowNotePicker('link-selected');
                            }}
                            title="Link a different existing note"
                            className="h-8 px-2.5 rounded-md text-[12px] font-medium bg-[#F3F3F5] dark:bg-[#323235] text-[#333333] dark:text-[#DCDCDC] hover:bg-[#E7E7EB] dark:hover:bg-[#3D3D42] whitespace-nowrap cursor-pointer"
                          >
                            Swap
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSelectedNode({ linkedNoteId: null })}
                            title="Unlink note (keep shape text)"
                            aria-label="Unlink note"
                            className="h-8 w-8 flex items-center justify-center rounded-md text-[#6B6B6B] dark:text-[#A4A4A4] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
                          >
                            <Link2Off className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] p-3 space-y-2.5">
                        {selectedNode.linkedNoteId && (
                          <div className="text-[12px] text-[#C42B1C] dark:text-[#FF99A4]">
                            Linked file "{selectedNode.linkedNoteId}" no longer exists.
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <label className="flex items-center gap-1.5 text-[11px] text-[#6B6B6B] dark:text-[#9A9A9A]">
                            <FolderOpen className="w-3 h-3" />
                            <span>Target folder for new note</span>
                          </label>
                          <select
                            value={createFolderId}
                            onChange={(e) => setCreateFolderId(e.target.value)}
                            className="w-full h-7 px-2 rounded text-[12px] bg-[#F5F5F7] dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none"
                          >
                            <option value="">Workspace root</option>
                            {workspaceFolders.map((folder) => (
                              <option key={folder.id} value={folder.id}>
                                {folder.id}
                              </option>
                            ))}
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={creatingNoteForNodeId === selectedNode.id}
                          onClick={() => handleCreateAndLinkNote(selectedNode)}
                          className="w-full flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-[12.5px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          <FilePlus2 className="w-3.5 h-3.5" />
                          <span>
                            {creatingNoteForNodeId === selectedNode.id
                              ? 'Creating Note...'
                              : 'Create Note from Shape'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setNotePickerQuery('');
                            setShowNotePicker('link-selected');
                          }}
                          className="w-full flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-[12px] font-medium bg-[#F3F3F5] dark:bg-[#323235] text-[#1A1A1A] dark:text-[#F3F3F3] hover:bg-[#E7E7EB] dark:hover:bg-[#3D3D42] whitespace-nowrap cursor-pointer"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Link Existing Note...</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Shape Type */}
                  <div className="space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Shape Style
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {SHAPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.type}
                          type="button"
                          onClick={() => updateSelectedNode({ shape: opt.type })}
                          className={`h-7 px-2 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                            selectedNode.shape === opt.type
                              ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF] border border-[#0067C0]/40 dark:border-[#60CDFF]/40'
                              : 'bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Color Accent */}
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Color
                    </div>
                    <div className="flex items-center gap-1.5">
                      {COLOR_KEYS.map((c) => {
                        const active = selectedNode.color === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            title={SHAPE_COLOR_STYLES[c].label}
                            aria-label={`Set color ${SHAPE_COLOR_STYLES[c].label}`}
                            onClick={() => updateSelectedNode({ color: c })}
                            className={`w-7 h-7 rounded-md flex items-center justify-center border cursor-pointer transition-transform ${
                              active
                                ? 'border-[#0067C0] dark:border-[#60CDFF] scale-105'
                                : 'border-black/[0.12] dark:border-white/[0.14]'
                            }`}
                            style={{ backgroundColor: `${SHAPE_COLOR_STYLES[c].swatch}22` }}
                          >
                            {active ? (
                              <Check
                                className="w-3.5 h-3.5"
                                style={{ color: SHAPE_COLOR_STYLES[c].swatch }}
                              />
                            ) : (
                              <span
                                className="w-3 h-3 rounded-sm"
                                style={{ backgroundColor: SHAPE_COLOR_STYLES[c].swatch }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Shape Notes */}
                  <div className="space-y-1.5">
                    <label className="block text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Shape Notes (included if creating a note)
                    </label>
                    <textarea
                      rows={3}
                      value={selectedNode.notes ?? ''}
                      onChange={(e) => updateSelectedNode({ notes: e.target.value }, false)}
                      placeholder="Optional details or context for this step..."
                      className="w-full px-2.5 py-1.5 rounded-md text-[12.5px] bg-white dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF] resize-y"
                    />
                  </div>

                  {/* Connected Arrows Summary */}
                  <div className="space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4] tabular-nums">
                      Connections ({selectedIncomingEdges.length} in · {selectedOutgoingEdges.length} out)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={duplicateSelectedNode}
                        className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelection}
                        className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#C42B1C] dark:text-[#FF99A4] hover:bg-[#C42B1C]/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : selectedEdge ? (
              <>
                <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.06] shrink-0">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3] truncate">
                      Arrow Properties
                    </div>
                    <div className="text-[11.5px] text-[#6B6B6B] dark:text-[#9A9A9A] truncate">
                      {nodeMap.get(selectedEdge.fromNodeId)?.label ?? 'Source'} →{' '}
                      {nodeMap.get(selectedEdge.toNodeId)?.label ?? 'Target'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedEdgeId(null)}
                    aria-label="Close arrow inspector"
                    className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Arrow Label
                    </label>
                    <input
                      type="text"
                      value={selectedEdge.label ?? ''}
                      onChange={(e) =>
                        updateSelectedEdge({ label: e.target.value || undefined }, false)
                      }
                      placeholder="e.g. Yes, Approved, Retry..."
                      className="w-full h-8 px-2.5 rounded-md text-[12.5px] bg-white dark:bg-[#1E1E20] border border-black/[0.1] dark:border-white/[0.1] text-[#1A1A1A] dark:text-[#F3F3F3] outline-none focus:border-[#0067C0] dark:focus:border-[#60CDFF]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Routing Style
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'curved', label: 'Curved' },
                          { id: 'elbow', label: 'Elbow' },
                          { id: 'straight', label: 'Straight' },
                        ] as Array<{ id: FlowchartEdgeRouting; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateSelectedEdge({ routing: opt.id })}
                          className={`h-7 px-2 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                            selectedEdge.routing === opt.id
                              ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF] border border-[#0067C0]/40 dark:border-[#60CDFF]/40'
                              : 'bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11.5px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                      Arrowheads
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'forward', label: 'One-way', icon: ArrowRight },
                          { id: 'both', label: 'Both', icon: ArrowLeftRight },
                          { id: 'none', label: 'Line', icon: Minus },
                        ] as Array<{
                          id: FlowchartArrowMode;
                          label: string;
                          icon: React.ComponentType<{ className?: string }>;
                        }>
                      ).map(({ id, label, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => updateSelectedEdge({ arrowMode: id })}
                          className={`flex items-center justify-center gap-1 h-7 px-2 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer ${
                            selectedEdge.arrowMode === id
                              ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/18 text-[#0067C0] dark:text-[#60CDFF] border border-[#0067C0]/40 dark:border-[#60CDFF]/40'
                              : 'bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC]'
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                        Start Anchor
                      </label>
                      <select
                        value={selectedEdge.fromAnchor}
                        onChange={(e) =>
                          updateSelectedEdge({ fromAnchor: e.target.value as FlowchartAnchor })
                        }
                        className="w-full h-7 px-2 rounded text-[12px] bg-white dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3]"
                      >
                        <option value="auto">Auto cling</option>
                        <option value="top">Top</option>
                        <option value="right">Right</option>
                        <option value="bottom">Bottom</option>
                        <option value="left">Left</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A4A4A4]">
                        End Anchor
                      </label>
                      <select
                        value={selectedEdge.toAnchor}
                        onChange={(e) =>
                          updateSelectedEdge({ toAnchor: e.target.value as FlowchartAnchor })
                        }
                        className="w-full h-7 px-2 rounded text-[12px] bg-white dark:bg-[#1E1E20] border border-black/[0.08] dark:border-white/[0.08] text-[#1A1A1A] dark:text-[#F3F3F3]"
                      >
                        <option value="auto">Auto cling</option>
                        <option value="top">Top</option>
                        <option value="right">Right</option>
                        <option value="bottom">Bottom</option>
                        <option value="left">Left</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedEdge({
                          fromNodeId: selectedEdge.toNodeId,
                          toNodeId: selectedEdge.fromNodeId,
                          fromAnchor: selectedEdge.toAnchor,
                          toAnchor: selectedEdge.fromAnchor,
                        })
                      }
                      className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#333333] dark:text-[#DCDCDC] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>Reverse</span>
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelection}
                      className="flex-1 flex items-center justify-center gap-1.5 h-7 px-2 rounded-md text-[12px] font-medium bg-white dark:bg-[#2A2A2D] border border-black/[0.08] dark:border-white/[0.08] text-[#C42B1C] dark:text-[#FF99A4] hover:bg-[#C42B1C]/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
};
