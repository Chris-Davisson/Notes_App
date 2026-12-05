import { memo, useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { CanvasEdge, CanvasNode, CanvasRect, CanvasSide } from '../../contracts/canvas';
import type { SnapGuide } from '../../shared/canvas-layout';
import { lengthToken } from '../tokens';
import { colorOf } from './CanvasNode';
import { anchorPoint, edgePath, intersects, pickSides, sideTowards, sideVector, type EdgeCurve, type EdgePath, type Point } from './geometry';

export interface EdgeHandlers {
  onEdgePress(e: ReactPointerEvent, id: string): void;
  onEdgeEdit(id: string): void;
  onLabel(id: string, label: string): void;
  onLabelDone(): void;
}

export interface DraftEdge {
  from: string;
  side: CanvasSide;
  to: Point;
}

interface Geometry extends EdgePath {
  arrowTo: string | null;
  arrowFrom: string | null;
}

/** Per edge: its path, reused while neither end's node object changed. */
const cache = new WeakMap<CanvasEdge, { from: CanvasNode; to: CanvasNode; geo: Geometry }>();

function arrow(tip: Point, side: CanvasSide, size: number): string {
  const v = sideVector(side);
  const bx = tip.x + v.x * size;
  const by = tip.y + v.y * size;
  const px = -v.y * (size / 2);
  const py = v.x * (size / 2);
  return `M ${tip.x} ${tip.y} L ${bx + px} ${by + py} L ${bx - px} ${by - py} Z`;
}

function curveOf(edge: CanvasEdge): EdgeCurve {
  const c = edge['x-curve'];
  return c === 'straight' || c === 'step' ? c : 'bezier';
}

function lineClassOf(edge: CanvasEdge): string {
  const l = edge['x-line'];
  if (l === 'dashed') return ' is-dashed';
  if (l === 'dotted') return ' is-dotted';
  if (l === 'animated') return ' is-animated';
  return '';
}

function geometryOf(edge: CanvasEdge, from: CanvasNode, to: CanvasNode, arrowSize: number): Geometry {
  const hit = cache.get(edge);
  if (hit && hit.from === from && hit.to === to) return hit.geo;
  const { fromSide, toSide } = pickSides(from, to, edge.fromSide, edge.toSide);
  const start = anchorPoint(from, fromSide);
  const end = anchorPoint(to, toSide);
  const geo: Geometry = {
    ...edgePath(start, fromSide, end, toSide, curveOf(edge)),
    arrowTo: (edge.toEnd ?? 'arrow') === 'arrow' ? arrow(end, toSide, arrowSize) : null,
    arrowFrom: edge.fromEnd === 'arrow' ? arrow(start, fromSide, arrowSize) : null,
  };
  cache.set(edge, { from, to, geo });
  return geo;
}

interface Props {
  edges: readonly CanvasEdge[];
  nodes: ReadonlyMap<string, CanvasNode>;
  /** World rect worth drawing; edges outside it are skipped. */
  view: CanvasRect;
  selectedEdge: string | null;
  editingEdge: string | null;
  draft: DraftEdge | null;
  guides?: readonly SnapGuide[];
  /** Below `lowDetailZoom`: every edge of one color as one path, no labels, no hit targets. */
  lowDetail: boolean;
  handlers: EdgeHandlers;
}

/** Edges and their labels, ported from StrataCanvas `ConnectorLayer.tsx`. Memoized: panning inside the culled area redraws nothing. */
export const ConnectorLayer = memo(function ConnectorLayer({ edges, nodes, view, selectedEdge, editingEdge, draft, guides, lowDetail, handlers }: Props) {
  const arrowSize = lengthToken('size', 'edge-arrow');
  const drawn: { edge: CanvasEdge; geo: Geometry }[] = [];
  for (const edge of edges) {
    const from = nodes.get(edge.fromNode);
    const to = nodes.get(edge.toNode);
    if (!from || !to) continue;
    const geo = geometryOf(edge, from, to, arrowSize);
    if (edge.id === selectedEdge || edge.id === editingEdge || intersects(view, geo.bounds)) drawn.push({ edge, geo });
  }

  let draftPath: string | null = null;
  const draftFrom = draft ? nodes.get(draft.from) : undefined;
  if (draft && draftFrom) draftPath = edgePath(anchorPoint(draftFrom, draft.side), draft.side, draft.to, sideTowards(anchorPoint(draftFrom, draft.side), draft.to)).d;

  if (lowDetail) {
    // Hundreds of edges in view at once: a few paths instead of thousands of elements.
    const byColor = new Map<string, { lines: string[]; arrows: string[] }>();
    for (const { edge, geo } of drawn) {
      const key = edge.id === selectedEdge ? 'selected' : (colorOf(edge.color) ?? '');
      let group = byColor.get(key);
      if (!group) byColor.set(key, (group = { lines: [], arrows: [] }));
      group.lines.push(geo.d);
      if (geo.arrowTo) group.arrows.push(geo.arrowTo);
      if (geo.arrowFrom) group.arrows.push(geo.arrowFrom);
    }
    return (
      <svg className="wb-edges" aria-hidden>
        {[...byColor].map(([key, group]) => (
          <g key={key} className={`wb-edge${key === 'selected' ? ' is-selected' : ''}`} style={key && key !== 'selected' ? ({ '--edge-color': key } as CSSProperties) : undefined}>
            <path className="wb-edge__line" d={group.lines.join(' ')} />
            <path className="wb-edge__arrow" d={group.arrows.join(' ')} />
          </g>
        ))}
      </svg>
    );
  }

  return (
    <>
      <svg className="wb-edges" aria-hidden>
        {drawn.map(({ edge, geo }) => {
          const color = colorOf(edge.color);
          const cls = `wb-edge${edge.id === selectedEdge ? ' is-selected' : ''}${lineClassOf(edge)}`;
          return (
            <g key={edge.id} className={cls} style={color ? ({ '--edge-color': color } as CSSProperties) : undefined}>
              <path className="wb-edge__hit" d={geo.d} onPointerDown={(e) => handlers.onEdgePress(e, edge.id)} onDoubleClick={() => handlers.onEdgeEdit(edge.id)} />
              <path className="wb-edge__line" d={geo.d} />
              {geo.arrowTo && <path className="wb-edge__arrow" d={geo.arrowTo} />}
              {geo.arrowFrom && <path className="wb-edge__arrow" d={geo.arrowFrom} />}
            </g>
          );
        })}
        {draftPath && <path className="wb-edge__draft" d={draftPath} />}
        {guides?.map((g, idx) =>
          g.axis === 'x' ? (
            <line key={idx} className="wb-snap-guide" x1={g.at} y1={g.from} x2={g.at} y2={g.to} />
          ) : (
            <line key={idx} className="wb-snap-guide" x1={g.from} y1={g.at} x2={g.to} y2={g.at} />
          ),
        )}
      </svg>
      {drawn.map(({ edge, geo }) =>
        edge.id === editingEdge ? (
          <LabelInput key={edge.id} edge={edge} at={geo.label} handlers={handlers} />
        ) : edge.label ? (
          <div
            key={edge.id}
            className={`wb-edge-label${edge.id === selectedEdge ? ' is-selected' : ''}`}
            style={{ transform: `translate(${geo.label.x}px, ${geo.label.y}px) translate(-50%, -50%)` }}
            onPointerDown={(e) => handlers.onEdgePress(e, edge.id)}
            onDoubleClick={() => handlers.onEdgeEdit(edge.id)}
          >
            {edge.label}
          </div>
        ) : null,
      )}
    </>
  );
});

function LabelInput({ edge, at, handlers }: { edge: CanvasEdge; at: Point; handlers: EdgeHandlers }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  return (
    <div className="wb-edge-label is-editing" style={{ transform: `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)` }} data-no-drag onPointerDown={(e) => e.stopPropagation()}>
      <input
        ref={input}
        className="wb-edge-label__input"
        data-card-body
        value={edge.label ?? ''}
        placeholder="Label"
        onChange={(e) => handlers.onLabel(edge.id, e.target.value)}
        onBlur={handlers.onLabelDone}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.stopPropagation();
            handlers.onLabelDone();
          }
        }}
      />
    </div>
  );
}
