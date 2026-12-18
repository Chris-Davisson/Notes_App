import type { WsPath } from './paths';

/**
 * Block: text-index (main). Full-text search over the workspace's text files
 * (VISION Clarification 4, Phase 6 decisions 1–6): an in-memory index in a
 * worker thread, built from the workspace-scanner pass and kept current from
 * watcher changes and the app's own writes. Disk is the source: unsaved
 * buffer text is not searched.
 *
 * Query syntax (decision 5): every word must match, the last also as a
 * prefix; `"quoted phrases"` must appear exactly; `in:folder/` keeps files
 * under that folder. Matching ignores case and accents.
 */
export interface SearchHit {
  path: WsPath;
  score: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** Matching files, of which `hits` are the best. */
  total: number;
  /** Only the highest-ranked candidates have been checked against the quoted phrase. */
  partial?: boolean;
  /** False while the open-time index is still being built: results may be missing files. */
  ready: boolean;
  /** Search stopped working and gave up restarting: `search:retry` starts it again. */
  unavailable?: boolean;
}

export interface SearchSnippet {
  /** For JSON Canvas, the stable identity behind this line of extracted text. */
  target?: { kind: 'node' | 'edge'; id: string };
  /** 1-based line in the file's searchable text (the file itself for notes and code). */
  line: number;
  text: string;
  /** Matched spans in `text`, UTF-16 offsets. */
  ranges: [number, number][];
}

export interface TextIndexInvoke {
  'search:query': { args: [query: string, limit: number, verifyAll?: boolean]; result: SearchResult };
  /** Matching lines for files from a result, at most a few each. */
  'search:snippets': { args: [query: string, paths: WsPath[]]; result: Record<string, SearchSnippet[]> };
  /** After `search:failed`: rebuild the index in a fresh worker. */
  'search:retry': { args: []; result: void };
}

export interface TextIndexEvents {
  /** The open-time index is built (again, after a restart). */
  'search:ready': [];
  /** Search stopped and gave up restarting: results read as unavailable until `search:retry`. */
  'search:failed': [];
}
