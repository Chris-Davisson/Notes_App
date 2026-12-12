import type { CanvasDocument, CanvasTextNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';

/**
 * A blank page column belongs to the editor until the first nonblank edit.
 * Cancel, blur and unmount of a placeholder never issue a Canvas command.
 */
export function insertPageColumn(doc: CanvasDocument, node: CanvasTextNode): boolean {
  if (!node.text.trim() || doc.snapshot().data.nodes.some((n) => n.id === node.id)) return false;
  return doc.apply({ type: 'add', nodes: [node] }, { merge: `text:${node.id}` });
}

/**
 * A persisted text node may be an unlabelled shape or have attached edges.
 * Only resize after an edit to this exact node. A replacement from a second
 * view or an external reload owns its own geometry.
 */
export function finishPageEdit(doc: CanvasDocument, edited: CanvasTextNode | null, syncHeight: (id: string) => void) {
  if (!edited || !doc.snapshot().data.nodes.includes(edited)) return;
  if (edited.text.trim() && !edited['x-shape']) syncHeight(edited.id);
  doc.seal();
}

/**
 * Renaming a page remounts it under a different path. Keep the first column
 * editable while the move runs, and transfer it only to the same tab's new
 * path. The new view can mount before the move's tree refresh resolves.
 */
export interface MovingColumn {
  workspaceId: string;
  destination: WsPath;
  node: CanvasTextNode;
  focus: boolean;
  settled: Promise<boolean>;
  finish(safe: boolean): void;
}

const movingColumns = new Map<string, MovingColumn>();

export function beginColumnMove(workspaceId: string, tab: string, destination: WsPath, node: CanvasTextNode): MovingColumn {
  let finish!: (safe: boolean) => void;
  const settled = new Promise<boolean>((resolve) => { finish = resolve; });
  const move = { workspaceId, destination, node, focus: true, settled, finish };
  movingColumns.set(tab, move);
  return move;
}

/** Navigation must wait for the destination editor (or a cancelled rename)
 * to push the first line through canvas-document's queued serialization. */
export function pendingPageEdits(workspaceId: string): Promise<boolean> | undefined {
  const pending = [...movingColumns.values()].filter((move) => move.workspaceId === workspaceId && move.node.text.trim());
  if (pending.length) return Promise.all(pending.map((move) => move.settled)).then((results) => results.every(Boolean));
}

export function movingColumnFor(tab: string, path: WsPath): MovingColumn | undefined {
  const move = movingColumns.get(tab);
  if (!move || move.destination !== path) return;
  return move;
}

export function takeMovedColumn(tab: string, path: WsPath): MovingColumn | undefined {
  const move = movingColumnFor(tab, path);
  if (!move) return;
  movingColumns.delete(tab);
  queueMicrotask(() => move.finish(true));
  return move;
}

export function cancelColumnMove(tab: string, move: MovingColumn): boolean {
  if (movingColumns.get(tab) !== move) return false;
  movingColumns.delete(tab);
  queueMicrotask(() => move.finish(true));
  return true;
}
