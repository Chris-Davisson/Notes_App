import type { WsPath } from './paths';

/**
 * Block: operation-stack (main). Workspace-level undoable operations
 * (VISION Clarification 8). Undo checks the mtime of every touched file first.
 */
export type OperationKind = 'move' | 'trash' | 'restore' | 'referenceRepair' | 'addTask';

/** A Markdown line or stable Page column. An unselected page links to the file. */
export type TaskAnchor = { kind: 'line'; line: number } | { kind: 'node'; id: string } | { kind: 'page' };

export interface AddTaskRequest {
  source: WsPath;
  anchor: TaskAnchor;
  title: string;
  board: WsPath;
  /** Null only for a new .kanban file. The chosen lane belongs to this exact revision. */
  version: { mtimeMs: number; hash: string } | null;
  lane: number;
}

export interface LinkedTask {
  board: WsPath;
  lane: string;
  title: string;
  checked: boolean;
  /** One-based source line of the card and its original link destination. */
  line: number;
  raw: string;
}

export type AddTaskResult = { ok: true; operation: OperationSummary; task: LinkedTask } | Extract<OperationResult, { ok: false }>;

export interface OperationSummary {
  id: string;
  kind: OperationKind;
  label: string;
  time: number;
  /** Paths affected by this operation. Moves and deletions list the file or folder first. */
  touched: WsPath[];
  /** Original path before a `move` operation, used to retarget open tabs on undo/redo. */
  from?: WsPath;
  undone: boolean;
}

export type UndoResult =
  | { ok: true }
  | { ok: false; reason: 'changedSince'; changed: WsPath[] }
  | { ok: false; reason: 'notFound' | 'alreadyUndone' | 'error'; message?: string };

export type RedoResult =
  | { ok: true }
  | { ok: false; reason: 'changedSince'; changed: WsPath[] }
  | { ok: false; reason: 'notFound' | 'notUndone' | 'error'; message?: string };

export type OperationResult =
  | { ok: true; operation: OperationSummary }
  | {
    ok: false;
    reason: 'conflict' | 'exists' | 'notFound' | 'error';
    message?: string;
    /** Undo cannot keep a copy of this item; the caller may offer a plain delete instead. */
    noUndo?: true;
  };

export interface MoveOptions {
  /** Rewrite every reference to the moved file or folder (VISION Clarification 7). */
  rewriteReferences: boolean;
  /** Files with unsaved edits: their links are left alone (and show as broken). */
  skip?: WsPath[];
}

export interface OperationInvoke {
  'ops:addTask': { args: [request: AddTaskRequest, sessionId: string]; result: AddTaskResult };
  /** A move and, with `rewriteReferences`, every link rewrite it needs: one operation, one undo. */
  'ops:move': { args: [from: WsPath, to: WsPath, options?: MoveOptions]; result: OperationResult };
  /** Send to the OS Trash and keep a workspace-session undo snapshot. */
  'ops:trash': { args: [path: WsPath]; result: OperationResult };
  /** Points every link in `source` written as `raw` at `target` instead (Broken References). */
  'ops:repairReference': { args: [source: WsPath, raw: string, target: WsPath]; result: OperationResult };
  'ops:restore': { args: [path: WsPath, hash: string]; result: OperationResult };
  'ops:list': { args: []; result: OperationSummary[] };
  /** `force` applies the undo after the user has seen the files changed since. */
  'ops:undo': { args: [id: string, force: boolean]; result: UndoResult };
  /** Reapplies an undone workspace operation after checking post-undo mtimes (unless `force`). */
  'ops:redo': { args: [id: string, force: boolean]; result: RedoResult };
}

export interface OperationEvents {
  'ops:changed': [operations: OperationSummary[]];
}
