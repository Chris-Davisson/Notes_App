import type { CanvasNode } from '../../contracts/canvas';

/**
 * Annotation shapes on a board. Each is a JSON Canvas text node carrying an
 * `x-shape` field, so other tools still read it as a text card, and it keeps
 * a label, a color, connectors and undo like any card.
 * - `sticky`: a filled note.
 * - `block`: a solid filled box.
 * - `rect`, `ellipse`, `diamond`: outlines with a transparent inside; presses
 *   inside an unselected outline reach whatever lies under it (an image).
 */
export type CardShape = 'sticky' | 'block' | 'rect' | 'ellipse' | 'diamond';

export const SHAPE_KEY = 'x-shape';

export interface ShapeSpec {
  shape: CardShape;
  label: string;
  /** A JSON Canvas preset color, `1`–`6`. */
  color: string;
}

export const SHAPES: readonly ShapeSpec[] = [
  { shape: 'sticky', label: 'Sticky Note', color: '3' },
  { shape: 'block', label: 'Block', color: '5' },
  { shape: 'rect', label: 'Rectangle', color: '1' },
  { shape: 'ellipse', label: 'Ellipse', color: '1' },
  { shape: 'diamond', label: 'Diamond', color: '1' },
];

const KNOWN = new Set<string>(SHAPES.map((s) => s.shape));

/** The node's shape, or null for an ordinary card. Only text nodes take a shape. */
export function shapeOf(node: CanvasNode): CardShape | null {
  if (node.type !== 'text') return null;
  const v = node[SHAPE_KEY];
  return typeof v === 'string' && KNOWN.has(v) ? (v as CardShape) : null;
}

/** Outline shapes draw only their stroke and let presses through their inside. */
export function isOutline(shape: CardShape | null): shape is 'rect' | 'ellipse' | 'diamond' {
  return shape === 'rect' || shape === 'ellipse' || shape === 'diamond';
}
