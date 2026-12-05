import type { WsPath } from './paths';

/**
 * Block: operation-stack (main). Workspace-level undoable operations
 * (VISION Clarification 8). Undo checks the mtime of every touched file first.
 */
export type OperationKind = 'move' | 'restore' | 'referenceRepair';

export interface OperationSummary {
  id: string;
  kind: OperationKind;
  label: string;
  time: number;
  /** Every file the operation wrote or moved. For a move, the moved file or folder comes first. */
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
  | { ok: false; reason: 'conflict' | 'exists' | 'notFound' | 'error'; message?: string };

export interface MoveOptions {
  /** Rewrite every reference to the moved file or folder (VISION Clarification 7). */
  rewriteReferences: boolean;
  /** Files with unsaved edits: their links are left alone (and show as broken). */
  skip?: WsPath[];
}

export interface OperationInvoke {
  /** A move and, with `rewriteReferences`, every link rewrite it needs: one operation, one undo. */
  'ops:move': { args: [from: WsPath, to: WsPath, options?: MoveOptions]; result: OperationResult };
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
