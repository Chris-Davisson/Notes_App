import type { WsPath } from './paths';

/**
 * Block: context-bundler (main). One Markdown document an LLM can take whole
 * (VISION Clarification 5, Phase 6 decisions 8–11): a header, the
 * relationships between the files, then each file in a `<file path="…">`
 * block. Starting files stay whole; linked files are cut to excerpts once the
 * bundle passes `bundleMaxBytes`.
 */
export type BundleScope =
  /** Notes and other files, each with the files they link to and that link to them, one step out. */
  | { kind: 'files'; paths: WsPath[] }
  /** Every text file under a folder. */
  | { kind: 'folder'; path: WsPath }
  /** Cards selected on a board: their files and text, the edges between them, one step out. */
  | { kind: 'board'; path: WsPath; nodeIds: string[] };

export interface BundleRequest {
  scope: BundleScope;
  /** Text of open buffers with unsaved edits, used in place of the file and marked. */
  unsaved: Record<string, string>;
}

export interface BundleFile {
  path: WsPath;
  /** Why it is in: a starting file, or a neighbour. */
  role: 'start' | 'neighbour';
  bytes: number;
  cut: boolean;
  unsaved: boolean;
}

export interface Bundle {
  text: string;
  files: BundleFile[];
  /** Neighbours with no room left under the cap, named in the header only. */
  leftOut: WsPath[];
  /** Board text cards included. */
  cards: number;
  /** Relationship lines in the bundle. */
  relationships: number;
  /** About four characters a token. */
  estimatedTokens: number;
}

export interface ContextBundlerInvoke {
  'bundle:build': { args: [request: BundleRequest]; result: Bundle };
  /** Puts text on the system clipboard (the renderer's clipboard needs focus). */
  'bundle:copy': { args: [text: string]; result: void };
}
