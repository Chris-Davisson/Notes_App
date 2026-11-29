import type { FileStat, TextFileContent, WsPath } from './paths';

/**
 * Block: write-path (main). The only mutation funnel (VISION Clarification 4):
 * mtime check → history record → atomic write / rename / delete with Windows
 * retry → watcher suppression. Reads go through this block too, so the mtime a
 * buffer holds always comes from the same stat the write check compares against.
 */
export type ReadTextResult =
  | { ok: true; content: TextFileContent }
  | { ok: false; reason: 'notFound' | 'binary' | 'denied' | 'error'; message?: string };

export type MutationResult =
  | { ok: true; stat: FileStat }
  | { ok: false; reason: 'conflict'; disk: FileStat | null }
  | { ok: false; reason: 'exists' | 'notFound' | 'denied' | 'error'; message?: string };

export interface WriteTextRequest {
  path: WsPath;
  /** Text without BOM, line endings exactly as they should land on disk. */
  text: string;
  bom: boolean;
  /** mtime the buffer last read. Null means the file must not exist yet. */
  expectedMtimeMs: number | null;
  /** Who is writing, for history (VISION Clarification 6). Default 'app'. */
  source?: WriteSource;
}

/**
 * `rewrite`: an operation's link rewrite or repair (VISION Clarification 7).
 * History records it as `app` but never folds it into a typing session, so the
 * version before the rewrite stays.
 */
export type WriteSource = 'app' | 'restore' | 'rewrite';

export interface MoveRequest {
  from: WsPath;
  to: WsPath;
  /** Case-only renames go through a temporary name internally. */
}

/** Main-internal hooks; history implements them (Phase 1b). */
export interface MutationHooks {
  beforeOverwrite(path: WsPath): Promise<void>;
  /** After a successful text write, with the text exactly as written. */
  afterWrite(path: WsPath, text: string, source: WriteSource): Promise<void>;
  beforeDelete(path: WsPath): Promise<void>;
  afterMove(from: WsPath, to: WsPath): Promise<void>;
}

/** The start of a text file, for a card preview (whiteboard-view). */
export type ReadPreviewResult =
  | { ok: true; text: string; truncated: boolean; mtimeMs: number }
  | { ok: false; reason: 'notFound' | 'binary' | 'denied' | 'error'; message?: string };

/** A PDF's page sizes in points, rotation applied, for a board's Fit to PDF (whiteboard-view). */
export type PdfPagesResult =
  | { ok: true; pages: { width: number; height: number }[] }
  | { ok: false; reason: 'notFound' | 'unreadable' | 'denied' | 'error'; message?: string };

export interface WritePathInvoke {
  'fs:readText': { args: [path: WsPath]; result: ReadTextResult };
  /** Up to `maxBytes` of a text file, decoded. Unlike `fs:readText` it is not a buffer read, so history is not told. */
  'fs:readPreview': { args: [path: WsPath, maxBytes: number]; result: ReadPreviewResult };
  /** The page sizes of a PDF (`unreadable` when none are found). Not a buffer read. */
  'fs:pdfPages': { args: [path: WsPath]; result: PdfPagesResult };
  'fs:writeText': { args: [request: WriteTextRequest]; result: MutationResult };
  'fs:createFile': { args: [path: WsPath, text: string]; result: MutationResult };
  'fs:createFolder': { args: [path: WsPath]; result: MutationResult };
  'fs:copy': { args: [from: WsPath, to: WsPath]; result: MutationResult };
  /** Plain move with no reference rewrite. In-app moves use `ops:move`, which calls this internally. */
  'fs:move': { args: [request: MoveRequest]; result: MutationResult };
  /** Moves to the OS Trash. */
  'fs:trash': { args: [path: WsPath]; result: MutationResult };
}
