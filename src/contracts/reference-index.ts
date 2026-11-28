import type { SourceRange } from './md-bridge';
import type { OperationSummary } from './operation-stack';
import type { WsPath } from './paths';

/**
 * Block: reference-index (main). Target path → every place that references it
 * (VISION Clarification 7): links in `.md`, file nodes in `.canvas`, relative
 * `href`/`src` in `.html`. Built from the workspace-scanner pass, kept current
 * from watcher changes and the app's own writes. Phase 6 builds backlinks and
 * search on it.
 */
export type ReferenceKind = 'mdLink' | 'mdImage' | 'mdDefinition' | 'wikiLink' | 'canvasFile' | 'htmlLink';

export interface ReferenceLocation {
  source: WsPath;
  kind: ReferenceKind;
  /**
   * The target: a link destination as md-bridge parses it (backslash escapes
   * resolved), a wikilink name, or a canvas node's `file`.
   */
  raw: string;
  /** Where the target is written in the source text (UTF-16 offsets), when known. */
  range: SourceRange | null;
  /** `.canvas` only. */
  nodeId?: string;
}

export type ReferenceStatus = 'ok' | 'broken' | 'ambiguous';

export interface Reference extends ReferenceLocation {
  /** The file it points to; null when broken or ambiguous. */
  target: WsPath | null;
  status: ReferenceStatus;
}

export interface BrokenReference extends ReferenceLocation {
  status: 'broken' | 'ambiguous';
  /** Existing files that could be meant, matched by file name. */
  suggestions: WsPath[];
}

export interface MovePlanFile {
  path: WsPath;
  /** Links in this file that the move changes. */
  links: number;
}

/** What an in-app move would rewrite (VISION Clarification 7, "Renames and Moves Inside the App"). */
export interface MovePlan {
  rewrites: MovePlanFile[];
  /** Links in `.html` files: listed, never rewritten. */
  listedOnly: MovePlanFile[];
  /** Files left alone: unsaved edits in a buffer, or a link whose text could not be located exactly. */
  skipped: (MovePlanFile & { reason: 'unsavedEdits' | 'unlocatable' })[];
}

export interface MovedOutside {
  /** Every move matched in one window; a folder moved outside the app arrives as many files. */
  moves: { from: WsPath; to: WsPath }[];
  /** The rewrite, undoable from Recent Operations or the toast. */
  operation: OperationSummary;
}

export interface ReferenceIndexInvoke {
  /** Every reference whose target is `path`. */
  'refs:incoming': { args: [path: WsPath]; result: Reference[] };
  /** `skip`: files with unsaved edits, left out of the rewrite. */
  'refs:planMove': { args: [from: WsPath, to: WsPath, skip: WsPath[]]; result: MovePlan };
  /** Broken and ambiguous links in `.md` and file nodes in `.canvas`, for the Broken References panel. */
  'refs:broken': { args: []; result: BrokenReference[] };
}

export interface ReferenceIndexEvents {
  /** The set of references changed; panels re-query. */
  'refs:changed': [];
  /** An external move was detected and its references were rewritten. */
  'refs:movedOutside': [moved: MovedOutside];
}
