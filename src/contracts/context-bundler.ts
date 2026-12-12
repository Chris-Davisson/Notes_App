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
  /** Leave these files out of reads, generated relationships and lists. Source text stays literal. */
  exclude?: WsPath[];
  /** Include resolved, one-hop links and adjacent cards' files by default. */
  includeNeighbours?: boolean;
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
  /** UTF-8 byte count of the complete clipboard text, including its header. */
  bytes: number;
  /** Starting material stays whole even if the resulting text exceeds the suggested budget. */
  overBudget: boolean;
  /** Missing, binary, over the text limit, or otherwise unreadable. */
  skipped: WsPath[];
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
  'bundle:build': { args: [request: BundleRequest, sessionId?: string]; result: Bundle };
  /** Puts text on the system clipboard (the renderer's clipboard needs focus). */
  'bundle:copy': { args: [text: string]; result: void };
}
