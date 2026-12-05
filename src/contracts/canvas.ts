import type { Unsubscribe, WsPath } from './paths';

/**
 * JSON Canvas 1.0 (https://jsoncanvas.org), the `.canvas` file format
 * (VISION Clarification 5). Every object keeps fields this app does not model,
 * `x-*` metadata and other tools' extensions included, so a save never drops
 * them. Block contracts that use these types: reference-index (2a),
 * canvas-document and whiteboard-view (2b).
 */
export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
export type CanvasEnd = 'none' | 'arrow';
/** A preset `"1"`–`"6"` or a hex color. */
export type CanvasColor = string;

interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor;
  [extra: string]: unknown;
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: 'text';
  text: string;
}

export interface CanvasFileNode extends CanvasNodeBase {
  type: 'file';
  /** Workspace-relative path, as Obsidian writes it. */
  file: string;
  subpath?: string;
}

export interface CanvasLinkNode extends CanvasNodeBase {
  type: 'link';
  url: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
  type: 'group';
  label?: string;
  background?: string;
  backgroundStyle?: 'cover' | 'ratio' | 'repeat';
}

export type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: CanvasColor;
  label?: string;
  [extra: string]: unknown;
}

/**
 * A parsed board: the nodes and edges that are valid JSON Canvas. Anything
 * else in the file (an agent's malformed node, a field this app does not
 * model) stays in the file's own object and is written back untouched.
 */
export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/* ---------------------------------------------------------------------------
 * Block: canvas-document (renderer). A board on top of a buffer-store text
 * buffer (VISION Clarifications 5 and 8). Edits are command objects with
 * per-canvas undo and redo. A command dirties the buffer; loading never does.
 * An external change to the file reloads the board and clears its undo stack.
 * ------------------------------------------------------------------------- */

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Everything a board edit can be. Positions and sizes are rounded to whole units when applied. */
export type CanvasCommand =
  /** New nodes go on top, new edges after the existing ones. */
  | { type: 'add'; nodes: CanvasNode[]; edges?: CanvasEdge[] }
  | { type: 'move'; positions: Record<string, { x: number; y: number }> }
  | { type: 'resize'; id: string; rect: CanvasRect }
  | { type: 'editText'; id: string; text: string }
  /** Deleting a node deletes the edges attached to it. */
  | { type: 'delete'; nodeIds: string[]; edgeIds: string[] }
  | { type: 'connect'; edge: CanvasEdge }
  /** An edge's label, or a group node's label. An empty label removes the field. */
  | { type: 'label'; id: string; label: string }
  /** A group node, inserted under every other node. */
  | { type: 'group'; group: CanvasGroupNode }
  /** Swaps a node for another with the same id, keeping its place in the file and its edges (Extract to Note File, Locate). */
  | { type: 'replace'; node: CanvasNode }
  /** Patches visual/semantic fields (`color`, `fromEnd`, `toEnd`, `x-line`, `x-curve`, `x-locked`) on nodes or edges; `undefined` deletes a field. */
  | { type: 'style'; nodeIds?: string[]; edgeIds?: string[]; patch: Record<string, string | boolean | undefined> }
  /** Brings cards to the front or sends them to the back (above groups) in paint order. */
  | { type: 'reorder'; nodeIds: string[]; order: 'front' | 'back' };

export type CanvasDocumentStatus = 'loading' | 'ready' | 'invalid' | 'error';

export interface CanvasDocumentSnapshot {
  status: CanvasDocumentStatus;
  /** Empty unless status is 'ready'. Nodes in file order, which is paint order. */
  data: CanvasData;
  /** Why the file is not a board (status 'invalid' or 'error'). */
  error?: string;
  /** The buffer is read-only (too large): commands are refused. */
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Changes on every update, so a snapshot can be compared by identity. */
  version: number;
}

export interface CanvasDocument {
  readonly path: WsPath;
  snapshot(): CanvasDocumentSnapshot;
  subscribe(listener: () => void): Unsubscribe;
  /**
   * Applies a command and records its undo step. Commands passing the same
   * `merge` key back to back form one step (typing in a card). False when the
   * board is not ready, read-only, or the command changes nothing.
   */
  apply(command: CanvasCommand, options?: { merge?: string }): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Ends any `merge` run, so the next command starts a new undo step. */
  seal(): void;
  /** Stops following the buffer. Pending text has already reached the buffer. */
  dispose(): void;
}
