import type { SourceRange } from './md-bridge';
import type { LinkedTask, OperationSummary } from './operation-stack';
import type { WsPath } from './paths';

/**
 * Block: reference-index (main). Target path → every place that references it
 * (`docs/VISION.md` Clarification 7): links in `.md`/`.markdown`/`.kanban`,
 * file nodes in `.canvas`/`.page`, and relative `href`/`src` in `.html`/`.htm`.
 * Built from `workspace-scanner`, kept current from watcher changes and writes,
 * and powers move rewrites, Broken References, Links panel, and Context Bundles.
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
  /** HTML links other than supported image references. */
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

/** An edge on a board between a card showing the file and another card (Phase 6 decision 7). */
export interface BoardNeighbour {
  board: WsPath;
  edgeId: string;
  /** Out: the edge starts at the file's card. */
  direction: 'out' | 'in';
  label: string | null;
  /** The other card: a file node's file, or a text node's first line. */
  other: { kind: 'file'; path: WsPath } | { kind: 'text'; text: string } | { kind: 'other'; nodeId: string };
}

export interface ReferenceIndexInvoke {
  /** Kanban destinations known to the scanner and existing cards linked to this source. */
  'refs:tasks': { args: [path: WsPath, sessionId: string]; result: { boards: WsPath[]; tasks: LinkedTask[] } };
  /** Every reference whose target is `path`. */
  'refs:incoming': { args: [path: WsPath]; result: Reference[] };
  /** Every reference `path` makes, resolved (Phase 6 decision 7). */
  'refs:outgoing': { args: [path: WsPath]; result: Reference[] };
  /** Edges on boards that touch a card showing `path`, read from the boards that show it (Phase 6 decision 7). */
  'refs:boardNeighbours': { args: [path: WsPath]; result: BoardNeighbour[] };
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
