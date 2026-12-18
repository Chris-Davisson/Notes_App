import { readFile, stat } from 'node:fs/promises';
import { constants as zlibConstants, gunzipSync, inflateRawSync, inflateSync, type ZlibOptions } from 'node:zlib';
import type {
  InspectArchiveResult,
  InspectSqliteResult,
  PdfPagesResult,
  QuerySqliteResult,
  ReadArchiveEntryResult,
  SqliteTableSummary,
} from '../../contracts/write-path';
import { extractArchiveEntry, listArchive, parseOfficeContainer } from '../../shared/binary-formats';
import { extensionOf } from '../../shared/mime';
import { pdfPageSizes } from '../../shared/pdf-pages';
import { decode } from '../../shared/text-codec';

/**
 * Reading files the app does not control (PDFs, archives, SQLite databases)
 * with every cost bounded: file size, bytes expanded by decompression in all,
 * archive entries listed and rows counted. The worker (`inspect-worker.ts`)
 * adds a time and memory limit around each request. Paths arrive resolved:
 * access checks stay in the main process.
 */
export interface InspectLimits {
  /** Files larger than this are not read (`inspectFileLimitBytes`). */
  fileBytes: number;
  /** Decompressed bytes in all, per request (`inspectExpandedLimitBytes`). */
  expandedBytes: number;
  /** Archive entries listed (`archiveEntryLimit`); the total still counts them all. */
  archiveEntries: number;
  /** Rows counted per SQLite table before showing "N+" (`sqliteCountLimit`). */
  sqliteCount: number;
}

interface InspectArgs {
  pdfPages: { absolute: string };
  inspectArchive: { absolute: string; name: string; entryMaxBytes: number };
  readArchiveEntry: { absolute: string; name: string; entryPath: string; maxBytes: number };
  inspectSqlite: { absolute: string };
  querySqlite: { absolute: string; sql: string; maxRows: number };
}

export interface InspectResults {
  pdfPages: PdfPagesResult;
  inspectArchive: InspectArchiveResult;
  readArchiveEntry: ReadArchiveEntryResult;
  inspectSqlite: InspectSqliteResult;
  querySqlite: QuerySqliteResult;
}

export type InspectKind = keyof InspectArgs;
export type InspectRequest = { [K in InspectKind]: { kind: K } & InspectArgs[K] }[InspectKind];
export type InspectResult = InspectResults[InspectKind];
/** Runs one inspection: in a worker in the app, in process in tests. */
export type Inspector = <R extends InspectRequest>(request: R) => Promise<InspectResults[R['kind']]>;

export const tooLarge = (message: string) => ({ ok: false, reason: 'tooLarge', message }) as const;

const megabytes = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;

function failed(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return { ok: false, reason: 'notFound', message: String(error) } as const;
  return { ok: false, reason: 'error', message: error instanceof Error ? error.message : String(error) } as const;
}

/** Decompression that stops at the request's remaining allowance (and an optional per-call cap). */
function expansionBudget(limit: number) {
  let left = limit;
  let hit = false;
  const run = (fn: (data: Uint8Array, options: ZlibOptions) => Buffer, extra: ZlibOptions = {}, perCall = Number.POSITIVE_INFINITY) =>
    (data: Uint8Array): Uint8Array | null => {
      if (left <= 0) {
        hit = true;
        return null;
      }
      try {
        const out = fn(data, { ...extra, maxOutputLength: Math.max(1, Math.min(perCall, left)) });
        left -= out.length;
        return new Uint8Array(out.buffer, out.byteOffset, out.length);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') hit = true;
        return null;
      }
    };
  return {
    run,
    /** Some decompression stopped at a limit. */
    hit: () => hit,
  };
}

/** Cache decompression for the same buffer within one request so listing and extraction do not gunzip twice. */
function memoizeOnce(fn: (data: Uint8Array) => Uint8Array | null): (data: Uint8Array) => Uint8Array | null {
  let cachedInput: Uint8Array | null = null;
  let cachedOutput: Uint8Array | null = null;
  return (data: Uint8Array) => {
    if (data === cachedInput) return cachedOutput;
    cachedInput = data;
    cachedOutput = fn(data);
    return cachedOutput;
  };
}

/** A plain Uint8Array view so archive slices copy only the entry, without duplicating the input file. */
async function readBytes(absolute: string): Promise<Uint8Array> {
  const bytes = await readFile(absolute);
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function pdfPages({ absolute }: InspectArgs['pdfPages'], limits: InspectLimits): Promise<PdfPagesResult> {
  const bytes = await readBytes(absolute);
  const budget = expansionBudget(limits.expandedBytes);
  // A cut-off stream still gives what it decoded so far.
  const pages = pdfPageSizes(bytes, budget.run(inflateSync, { finishFlush: zlibConstants.Z_SYNC_FLUSH }));
  if (pages) return { ok: true, pages };
  return budget.hit() ? tooLarge(`The PDF expands to more than ${megabytes(limits.expandedBytes)}.`) : { ok: false, reason: 'unreadable' };
}

async function inspectArchive({ absolute, name, entryMaxBytes }: InspectArgs['inspectArchive'], limits: InspectLimits): Promise<InspectArchiveResult> {
  const bytes = await readBytes(absolute);
  const budget = expansionBudget(limits.expandedBytes);
  const gunzip = memoizeOnce(budget.run(gunzipSync));
  const listing = listArchive(bytes, budget.run(inflateRawSync), gunzip, name);
  if (!listing) {
    return budget.hit()
      ? tooLarge(`The archive expands to more than ${megabytes(limits.expandedBytes)}.`)
      : { ok: false, reason: 'unreadable', message: 'Not a supported archive or container' };
  }
  const archive = listing.entries.length > limits.archiveEntries ? { ...listing, entries: listing.entries.slice(0, limits.archiveEntries) } : listing;
  // Office and EPUB parts: each part capped, all of them within what is left of the allowance.
  const partBytes = entryMaxBytes * 4;
  const inflatePart = budget.run(inflateRawSync, {}, partBytes);
  const text = new TextDecoder('utf-8', { fatal: false });
  const office = parseOfficeContainer(
    extensionOf(name) ?? '',
    (entry) => {
      const raw = extractArchiveEntry(bytes, entry, partBytes, inflatePart, gunzip);
      return raw ? text.decode(raw) : null;
    },
    () => listing.entries.filter((e) => !e.isDir).map((e) => e.path),
    name,
  );
  return { ok: true, archive, office };
}

async function readArchiveEntry({ absolute, name, entryPath, maxBytes }: InspectArgs['readArchiveEntry'], limits: InspectLimits): Promise<ReadArchiveEntryResult> {
  const bytes = await readBytes(absolute);
  const budget = expansionBudget(limits.expandedBytes);
  const gunzip = memoizeOnce(budget.run(gunzipSync));
  const listing = listArchive(bytes, budget.run(inflateRawSync), gunzip, name);
  const meta = listing?.entries.find((e) => e.path === entryPath.replace(/^\/+/, ''));
  if (meta && meta.uncompressedSize > maxBytes) return tooLarge('Entry exceeds preview size limit');
  const extracted = extractArchiveEntry(bytes, entryPath, maxBytes, budget.run(inflateRawSync, {}, maxBytes), gunzip);
  if (!extracted) return budget.hit() ? tooLarge('Entry exceeds preview size limit') : { ok: false, reason: 'unreadable', message: 'Could not extract entry' };
  const decoded = decode(extracted);
  return decoded.kind === 'binary' ? { ok: true, kind: 'binary', bytes: extracted } : { ok: true, kind: 'text', text: decoded.text, bytes: extracted };
}

interface SqliteStatement {
  get(): Record<string, unknown> | undefined;
  all(): Record<string, unknown>[];
  iterate(): IterableIterator<Record<string, unknown>>;
  columns?(): { name: string }[];
}
interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

async function openReadOnly(absolute: string): Promise<SqliteDatabase> {
  const sqlite = (await import('node:sqlite')) as unknown as { DatabaseSync: new (path: string, options: { readOnly: boolean }) => SqliteDatabase };
  return new sqlite.DatabaseSync(absolute, { readOnly: true });
}

async function inspectSqlite({ absolute }: InspectArgs['inspectSqlite'], limits: InspectLimits, sizeBytes: number): Promise<InspectSqliteResult> {
  const db = await openReadOnly(absolute);
  try {
    const master = db
      .prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all();
    const tables = master.map((row): SqliteTableSummary => {
      const name = String(row.name ?? '');
      const escaped = `"${name.replace(/"/g, '""')}"`;
      const columns = db.prepare(`PRAGMA table_info(${escaped})`).all().map((c) => ({
        name: String(c.name ?? ''),
        type: String(c.type ?? 'ANY'),
        notNull: Boolean(c.notnull),
        pk: Number(c.pk ?? 0) > 0,
      }));
      // Counting stops one past the limit, so a huge table or slow view stays cheap.
      let counted: number;
      try {
        counted = Number(db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${escaped} LIMIT ${limits.sqliteCount + 1})`).get()?.n ?? 0);
      } catch {
        counted = 0;
      }
      return {
        name,
        kind: row.type === 'view' ? 'view' : 'table',
        rowCount: Math.min(counted, limits.sqliteCount),
        ...(counted > limits.sqliteCount ? { rowCountCapped: true } : {}),
        sql: String(row.sql ?? ''),
        columns,
      };
    });
    return { ok: true, tables, sizeBytes };
  } finally {
    db.close();
  }
}

async function querySqlite({ absolute, sql, maxRows }: InspectArgs['querySqlite']): Promise<QuerySqliteResult> {
  const started = performance.now();
  const db = await openReadOnly(absolute);
  try {
    const statement = db.prepare(sql);
    const cap = Math.min(Math.max(1, Math.floor(maxRows)), 5000);
    // Rows one at a time, stopping at the cap: a query over millions of rows never loads them all.
    const raw: Record<string, unknown>[] = [];
    let truncated = false;
    for (const row of statement.iterate()) {
      if (raw.length === cap) {
        truncated = true;
        break;
      }
      raw.push(row);
    }
    const durationMs = Math.round((performance.now() - started) * 100) / 100;
    const columns = typeof statement.columns === 'function' ? statement.columns().map((c) => c.name) : raw[0] ? Object.keys(raw[0]) : [];
    const rows = raw.map((r) =>
      columns.map((column) => {
        const value = r[column];
        if (value === null || value === undefined) return 'NULL';
        if (value instanceof Uint8Array) return `<BLOB ${value.byteLength}B>`;
        return String(value);
      }),
    );
    return { ok: true, columns, rows, durationMs, truncated };
  } finally {
    db.close();
  }
}

function sqliteFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /not a database|file is encrypted/i.test(message) ? ({ ok: false, reason: 'unreadable', message } as const) : failed(error);
}

/** One request, every failure turned into a result. */
export async function runInspection<R extends InspectRequest>(request: R, limits: InspectLimits): Promise<InspectResults[R['kind']]> {
  return (await inspectOne(request, limits)) as InspectResults[R['kind']];
}

async function inspectOne(request: InspectRequest, limits: InspectLimits): Promise<InspectResult> {
  try {
    // Check every format before reading bytes or opening a SQLite connection.
    const file = await stat(request.absolute);
    if (!file.isFile()) return { ok: false, reason: 'error', message: 'Expected a regular file' };
    if (file.size > limits.fileBytes) return tooLarge(`The file is larger than ${megabytes(limits.fileBytes)}, too large to preview.`);
    switch (request.kind) {
      case 'pdfPages':
        return await pdfPages(request, limits);
      case 'inspectArchive':
        return await inspectArchive(request, limits);
      case 'readArchiveEntry':
        return await readArchiveEntry(request, limits);
      case 'inspectSqlite':
        return await inspectSqlite(request, limits, file.size).catch(sqliteFailure);
      case 'querySqlite':
        return await querySqlite(request);
    }
  } catch (error) {
    return failed(error);
  }
}
