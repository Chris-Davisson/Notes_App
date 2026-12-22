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
  | { ok: true; stat: FileStat; contentHash?: string }
  | { ok: false; reason: 'conflict'; disk: FileStat | null }
  | {
    ok: false;
    reason: 'exists' | 'notFound' | 'denied' | 'error';
    message?: string;
    /** Undo cannot keep a copy of this item (too large, a link or a special file); a plain delete still can. */
    noUndo?: true;
  };

export interface WriteTextRequest {
  path: WsPath;
  /** Text without BOM, line endings exactly as they should land on disk. */
  text: string;
  bom: boolean;
  /** mtime the buffer last read. Null means the file must not exist yet. */
  expectedMtimeMs: number | null;
  /** Detect changes made before the write even on a volume with coarse timestamps. */
  expectedHash?: string;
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
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'unreadable' | 'denied' | 'error'; message?: string };

/** A bounded byte slice of any file, for the universal binary, hex, WASM and 3D mesh views. */
export type ReadBytesResult =
  | { ok: true; bytes: Uint8Array; totalSize: number; mtimeMs: number }
  | { ok: false; reason: 'notFound' | 'denied' | 'error'; message?: string };

export interface ArchiveEntrySummary {
  path: string;
  isDir: boolean;
  compressedSize: number;
  uncompressedSize: number;
  mtimeMs: number | null;
  method: string;
}

export interface ArchiveSummary {
  format: 'zip' | 'tar' | 'gzip';
  totalEntries: number;
  totalUncompressedBytes: number;
  entries: ArchiveEntrySummary[];
}

export type OfficeBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; rows: string[][] };

export type OfficeSummary =
  | { type: 'document'; title: string; blocks: OfficeBlock[]; markdown: string }
  | { type: 'workbook'; sheets: { name: string; rows: string[][] }[] }
  | { type: 'presentation'; slides: { number: number; title: string; bullets: string[]; notes: string }[] }
  | { type: 'ebook'; title: string; creator: string; chapters: { id: string; title: string; paragraphs: string[] }[] };

export type InspectArchiveResult =
  | { ok: true; archive: ArchiveSummary; office: OfficeSummary | null }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'unreadable' | 'denied' | 'error'; message?: string };

export type ReadArchiveEntryResult =
  | { ok: true; kind: 'text' | 'binary'; text?: string; bytes: Uint8Array }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'unreadable' | 'denied' | 'error'; message?: string };

export interface SqliteColumnSummary {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
}

export interface SqliteTableSummary {
  name: string;
  kind: 'table' | 'view';
  rowCount: number;
  /** Counting stopped at `sqliteCountLimit`: there are more rows than `rowCount`. */
  rowCountCapped?: boolean;
  sql: string;
  columns: SqliteColumnSummary[];
}

export type InspectSqliteResult =
  | { ok: true; tables: SqliteTableSummary[]; sizeBytes: number }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'unreadable' | 'denied' | 'error'; message?: string };

export type QuerySqliteResult =
  | { ok: true; columns: string[]; rows: string[][]; durationMs: number; truncated: boolean }
  | { ok: false; reason: 'notFound' | 'tooLarge' | 'unreadable' | 'denied' | 'error'; message?: string };

export const DROP_IMAGE_LIMIT = 32 * 1024 * 1024;

/** The preload derives the native path from a File. Renderer strings are never accepted as native paths. */
export type DropSource =
  | { kind: 'native'; file: File | string; move: boolean }
  | { kind: 'bytes'; name: string; bytes: Uint8Array }
  | { kind: 'url'; url: string };

export interface DropResult {
  path: WsPath;
  /** Already in this workspace. Use the regular reference-aware move command. */
  existing?: boolean;
  warning?: string;
}

export interface WritePathInvoke {
  'fs:importDrop': { args: [dir: WsPath, source: DropSource, sessionId: string]; result: DropResult };
  'fs:readText': { args: [path: WsPath, sessionId?: string]; result: ReadTextResult };
  /** Up to `maxBytes` of a text file, decoded. Unlike `fs:readText` it is not a buffer read, so history is not told. */
  'fs:readPreview': { args: [path: WsPath, maxBytes: number]; result: ReadPreviewResult };
  /** The page sizes of a PDF (`unreadable` when none are found). Not a buffer read. */
  'fs:pdfPages': { args: [path: WsPath]; result: PdfPagesResult };
  /** Reads `[offset, offset + length)` of any file (clamped in main) for binary, hex, 3D and WASM inspection. */
  'fs:readBytes': { args: [path: WsPath, offset: number, length: number]; result: ReadBytesResult };
  /** Lists an archive (.zip, .tar, .tgz, .gz) and extracts structured Office/EPUB content when applicable. */
  'fs:inspectArchive': { args: [path: WsPath]; result: InspectArchiveResult };
  /** Reads a single entry inside an archive up to `archivePreviewLimitBytes`. */
  'fs:readArchiveEntry': { args: [path: WsPath, entryPath: string]; result: ReadArchiveEntryResult };
  /** Inspects a SQLite database file read-only (`node:sqlite`). */
  'fs:inspectSqlite': { args: [path: WsPath]; result: InspectSqliteResult };
  /** Runs a read-only SQL query against a SQLite database file. */
  'fs:querySqlite': { args: [path: WsPath, sql: string, limit: number]; result: QuerySqliteResult };
  'fs:writeText': { args: [request: WriteTextRequest, sessionId: string]; result: MutationResult };
  /** Back up the original bytes and authorize this document version for native editing. */
  'fs:backUpDocument': { args: [path: WsPath, backup: WsPath, expectedMtimeMs: number, sessionId: string]; result: MutationResult };
  'fs:createFile': { args: [path: WsPath, text: string, sessionId?: string]; result: MutationResult };
  'fs:createFolder': { args: [path: WsPath]; result: MutationResult };
  'fs:copy': { args: [from: WsPath, to: WsPath]; result: MutationResult };
  /** Plain move with no reference rewrite. In-app moves use `ops:move`, which calls this internally. */
  'fs:move': { args: [request: MoveRequest]; result: MutationResult };
  /** Moves to the OS Trash. */
  'fs:trash': { args: [path: WsPath]; result: MutationResult };
}
