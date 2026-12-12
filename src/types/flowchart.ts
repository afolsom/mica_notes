export type FlowchartShapeType = 'rectangle' | 'decision' | 'pill' | 'note';

export type FlowchartAnchor = 'auto' | 'top' | 'right' | 'bottom' | 'left';

export type FlowchartEdgeRouting = 'curved' | 'straight' | 'elbow';

export type FlowchartArrowMode = 'forward' | 'both' | 'none';

export type FlowchartColor = 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose' | 'violet';

export interface FlowchartNode {
  id: string;
  shape: FlowchartShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  notes?: string;
  color: FlowchartColor;
  linkedNoteId?: string | null;
}

export interface FlowchartEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromAnchor: FlowchartAnchor;
  toAnchor: FlowchartAnchor;
  label?: string;
  routing: FlowchartEdgeRouting;
  arrowMode: FlowchartArrowMode;
}

export interface FlowchartDocument {
  id: string;
  name: string;
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
  updatedAt: number;
}
