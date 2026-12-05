import type { CanvasNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import type { BoardNeighbour } from '../../contracts/reference-index';
import { parseCanvas } from '../../shared/canvas-format';
import { resolveCanvasTarget } from '../../shared/references/resolve';

/**
 * Block: reference-index. Edges on one board that touch the given nodes
 * (Phase 6 decision 7). The index knows which boards show a file and under
 * which node ids; the edges are read from the board's text when asked, so no
 * second copy of every board is kept.
 */
export function boardNeighbours(board: WsPath, text: string, nodeIds: readonly string[]): BoardNeighbour[] {
  const parsed = parseCanvas(text, { fileRefs: false });
  if (!parsed.ok) return [];
  const { nodes, edges } = parsed.canvas.data;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const mine = new Set(nodeIds);
  const out: BoardNeighbour[] = [];
  for (const e of edges) {
    const from = mine.has(e.fromNode);
    const to = mine.has(e.toNode);
    if (from === to) continue; // Not touching, or a card linked to itself or to another card of the same file.
    const otherId = from ? e.toNode : e.fromNode;
    out.push({ board, edgeId: e.id, direction: from ? 'out' : 'in', label: typeof e.label === 'string' && e.label ? e.label : null, other: describe(byId.get(otherId), otherId) });
  }
  return out;
}

const FIRST_LINE_CHARS = 80;

/** A card as a bundle or the Links panel names it. */
export function describe(node: CanvasNode | undefined, id: string): BoardNeighbour['other'] {
  if (node?.type === 'file') {
    const path = resolveCanvasTarget(node.file);
    if (path) return { kind: 'file', path };
  }
  if (node?.type === 'text') return { kind: 'text', text: (node.text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, FIRST_LINE_CHARS) };
  return { kind: 'other', nodeId: id };
}
