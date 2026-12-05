import type { CanvasRect, CanvasSide } from '../../contracts/canvas';

/**
 * Board geometry, ported from StrataCanvas `src/utils/geometry.ts` (VISION §2)
 * and narrowed to what JSON Canvas draws: rectangles, sides, curved edges.
 */
export interface Point {
  x: number;
  y: number;
}

/** How far an edge's control points reach out from its ends, as a share of the gap, and the bounds on it. */
const CURVE_REACH = 0.42;
const CURVE_MIN = 48;
const CURVE_MAX = 220;
/** Cards this close (or overlapping by this much) still count as facing each other. */
const FACING_SLACK = 16;

export function anchorPoint(r: CanvasRect, side: CanvasSide): Point {
  switch (side) {
    case 'top':
      return { x: r.x + r.width / 2, y: r.y };
    case 'right':
      return { x: r.x + r.width, y: r.y + r.height / 2 };
    case 'bottom':
      return { x: r.x + r.width / 2, y: r.y + r.height };
    case 'left':
      return { x: r.x, y: r.y + r.height / 2 };
  }
}

export function sideVector(side: CanvasSide): Point {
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

function faces(side: CanvasSide, dx: number, dy: number, gapX: number, gapY: number): boolean {
  switch (side) {
    case 'right':
      return dx > 0 && gapX >= -FACING_SLACK;
    case 'left':
      return dx < 0 && gapX >= -FACING_SLACK;
    case 'bottom':
      return dy > 0 && gapY >= -FACING_SLACK;
    case 'top':
      return dy < 0 && gapY >= -FACING_SLACK;
  }
}

/**
 * The sides an edge leaves and enters by. The file's sides win while they
 * still face each other; otherwise the facing pair is picked, so moving a
 * card past its neighbour re-routes the edge instead of looping it.
 */
export function pickSides(from: CanvasRect, to: CanvasRect, preferredFrom?: CanvasSide, preferredTo?: CanvasSide): { fromSide: CanvasSide; toSide: CanvasSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const gapX = dx >= 0 ? to.x - (from.x + from.width) : from.x - (to.x + to.width);
  const gapY = dy >= 0 ? to.y - (from.y + from.height) : from.y - (to.y + to.height);

  if (preferredFrom && preferredTo && faces(preferredFrom, dx, dy, gapX, gapY) && faces(preferredTo, -dx, -dy, gapX, gapY)) {
    return { fromSide: preferredFrom, toSide: preferredTo };
  }
  const horizontal =
    gapX > 0 || gapY > 0
      ? gapX >= gapY
      : Math.abs(dx) / Math.max(1, (from.width + to.width) / 2) >= Math.abs(dy) / Math.max(1, (from.height + to.height) / 2);
  if (horizontal) return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

/** The side of a card nearest to a point: where a dropped connection lands. */
export function nearestSide(r: CanvasRect, p: Point): CanvasSide {
  const d: [CanvasSide, number][] = [
    ['left', Math.abs(p.x - r.x)],
    ['right', Math.abs(p.x - (r.x + r.width))],
    ['top', Math.abs(p.y - r.y)],
    ['bottom', Math.abs(p.y - (r.y + r.height))],
  ];
  return d.reduce((best, cur) => (cur[1] < best[1] ? cur : best))[0];
}

/** The side a loose edge end (dragged to a point) enters by. */
export function sideTowards(start: Point, end: Point): CanvasSide {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'left' : 'right';
  return dy >= 0 ? 'top' : 'bottom';
}

export interface EdgePath {
  d: string;
  /** Midpoint of the curve, where a label sits. */
  label: Point;
  /** Box around the curve and its control points, for culling. */
  bounds: CanvasRect;
}

export type EdgeCurve = 'bezier' | 'straight' | 'step';

/** An edge path from one side to another: cubic Bézier (default), straight, or orthogonal step. */
export function edgePath(start: Point, fromSide: CanvasSide, end: Point, toSide: CanvasSide, curve: EdgeCurve = 'bezier'): EdgePath {
  if (curve === 'straight') {
    const minX = Math.min(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    return {
      d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
      label: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      bounds: { x: minX, y: minY, width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) },
    };
  }
  if (curve === 'step') {
    const horizontal = fromSide === 'left' || fromSide === 'right';
    const mx = Math.round((start.x + end.x) / 2);
    const my = Math.round((start.y + end.y) / 2);
    const d = horizontal
      ? `M ${start.x} ${start.y} L ${mx} ${start.y} L ${mx} ${end.y} L ${end.x} ${end.y}`
      : `M ${start.x} ${start.y} L ${start.x} ${my} L ${end.x} ${my} L ${end.x} ${end.y}`;
    const minX = Math.min(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    return {
      d,
      label: { x: mx, y: my },
      bounds: { x: minX, y: minY, width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) },
    };
  }
  const reach = Math.min(Math.max(Math.hypot(end.x - start.x, end.y - start.y) * CURVE_REACH, CURVE_MIN), CURVE_MAX);
  const v1 = sideVector(fromSide);
  const v2 = sideVector(toSide);
  const c1 = { x: start.x + v1.x * reach, y: start.y + v1.y * reach };
  const c2 = { x: end.x + v2.x * reach, y: end.y + v2.y * reach };
  const xs = [start.x, c1.x, c2.x, end.x];
  const ys = [start.y, c1.y, c2.y, end.y];
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    label: { x: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x, y: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y },
    bounds: { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY },
  };
}

export function intersects(a: CanvasRect, b: CanvasRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function containsCenter(container: CanvasRect, item: CanvasRect): boolean {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  return cx >= container.x && cx <= container.x + container.width && cy >= container.y && cy <= container.y + container.height;
}

export function containsPoint(r: CanvasRect, p: Point, slack = 0): boolean {
  return p.x >= r.x - slack && p.x <= r.x + r.width + slack && p.y >= r.y - slack && p.y <= r.y + r.height + slack;
}

/** The smallest rectangle around every rect, grown by `pad` on each side; null for none. */
export function boundsOf(rects: readonly CanvasRect[], pad = 0): CanvasRect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 };
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** A rect resized by dragging `handle` by (dx, dy), never smaller than `min`. */
export function resized(r: CanvasRect, handle: ResizeHandle, dx: number, dy: number, min: { width: number; height: number }): CanvasRect {
  let { x, y, width, height } = r;
  if (handle.includes('e')) width = Math.max(min.width, Math.round(r.width + dx));
  if (handle.includes('s')) height = Math.max(min.height, Math.round(r.height + dy));
  if (handle.includes('w')) {
    width = Math.max(min.width, Math.round(r.width - dx));
    x = r.x + r.width - width;
  }
  if (handle.includes('n')) {
    height = Math.max(min.height, Math.round(r.height - dy));
    y = r.y + r.height - height;
  }
  return { x, y, width, height };
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** The viewport that zooms by `factor` around a screen point, keeping that point still. */
export function zoomAt(vp: Viewport, cursor: Point, nextZoom: number): Viewport {
  const wx = (cursor.x - vp.x) / vp.zoom;
  const wy = (cursor.y - vp.y) / vp.zoom;
  return { x: cursor.x - wx * nextZoom, y: cursor.y - wy * nextZoom, zoom: nextZoom };
}

/** The viewport that shows `content` centred in a `size` area, zoom clamped to [min, max]. */
export function fitViewport(content: CanvasRect, size: { width: number; height: number }, min: number, max: number): Viewport {
  const zoom = Math.min(Math.max(Math.min(size.width / Math.max(content.width, 1), size.height / Math.max(content.height, 1)), min), max);
  return { x: size.width / 2 - (content.x + content.width / 2) * zoom, y: size.height / 2 - (content.y + content.height / 2) * zoom, zoom };
}

/** The world-space rect a viewport shows, grown by `margin` screen pixels on each side. */
export function visibleRect(vp: Viewport, size: { width: number; height: number }, margin: number): CanvasRect {
  const m = margin / vp.zoom;
  return { x: -vp.x / vp.zoom - m, y: -vp.y / vp.zoom - m, width: size.width / vp.zoom + m * 2, height: size.height / vp.zoom + m * 2 };
}
