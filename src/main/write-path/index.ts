import { createHash, randomUUID } from 'node:crypto';
import type { Dirent, Stats } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { constants as zlibConstants, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import type { FileStat, WsPath } from '../../contracts/paths';
import type { ExpectedSelfChange, FileChange } from '../../contracts/watcher';
import type {
  InspectArchiveResult,
  InspectSqliteResult,
  MoveRequest,
  MutationHooks,
  MutationResult,
  PdfPagesResult,
  QuerySqliteResult,
  ReadArchiveEntryResult,
  ReadBytesResult,
  ReadPreviewResult,
  ReadTextResult,
  SqliteTableSummary,
  WriteTextRequest,
} from '../../contracts/write-path';
import { extractArchiveEntry, listArchive, parseOfficeContainer } from '../../shared/binary-formats';
import { type IgnoreMatcher, isWriteTemp, WRITE_TEMP_PREFIX } from '../../shared/ignore';
import { extensionOf } from '../../shared/mime';
import { pdfPageSizes } from '../../shared/pdf-pages';
import { decode, encode } from '../../shared/text-codec';
import { toWsPath, wsDirname, wsJoin, wsPathKey } from '../../shared/workspace-path';
import { AccessError } from '../access';
import { loadRichDocs, richDocFormat } from '../rich-docs/format';
import { toFileStat } from '../fs-stat';

/**
 * Block: write-path (main). The only mutation funnel (VISION Clarification 4):
 * access check → mtime check → history hook → atomic write → watcher expectation.
 * The expectation is set before the final rename (a rename keeps the temp
 * file's mtime), so the watcher can never see the app's own write first.
 */
/** Undo cannot keep a copy of an item to restore; deleting it without Undo is still possible. */
class NoUndo extends Error {}

export type WriteFs = Pick<typeof nodeFs, 'lstat' | 'readdir' | 'readFile' | 'writeFile' | 'rename' | 'link' | 'unlink' | 'mkdir' | 'rmdir' | 'copyFile' | 'cp' | 'chmod' | 'utimes' | 'realpath'>;

export interface WritePathOptions {
  access: { resolve(path: WsPath, mode?: 'existing' | 'new'): Promise<string> };
  watcher: { expectSelfChange(change: ExpectedSelfChange): void };
  hooks?: MutationHooks;
  trash(absolute: string): Promise<void>;
  textSizeLimitBytes: number;
  renameRetryCount: number;
  renameRetryBackoffMs: number;
  caseInsensitive: boolean;
  ignored?: IgnoreMatcher;
  fs?: WriteFs;
  sleep?: (ms: number) => Promise<void>;
  /** Report inbound sync as external edits, including any new parent folders. */
  onSynced?: (changes: FileChange[]) => void;
  /** Every successful mutation, so the scanner's entry list stays current. */
  onMutated?: (changes: FileChange[], info?: MutationInfo) => void;
}

/** What a mutation callback may need beyond the changes. */
export interface MutationInfo {
  /** A save from the app's own editor: the path and the SHA-256 of the bytes written. */
  editorSave?: { path: WsPath; hash: string };
}

export const NO_HOOKS: MutationHooks = {
  beforeOverwrite: async () => {},
  afterWrite: async () => {},
  beforeDelete: async () => {},
  afterMove: async () => {},
};

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

function sameVersion(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

class WriteConflict extends Error {
  constructor(readonly disk: FileStat | null) {
    super('The file changed while saving.');
  }
}

export type WritePath = ReturnType<typeof createWritePath>;

/** Main-only. Keep original bytes, including native documents, outside renderer IPC. */
export interface TrashSnapshot {
  path: WsPath;
  entries: Map<WsPath, { mode: number; mtimeMs: number; bytes: Buffer | null }>;
  size: number;
}

export function createWritePath(options: WritePathOptions) {
  const fs = options.fs ?? nodeFs;
  const hooks = options.hooks ?? NO_HOOKS;
  const ignored = options.ignored ?? (() => false);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const locks = new Map<string, Promise<unknown>>();
  // Approval belongs to exact bytes in this workspace session. A version
  // produced by another editor needs its own backup, even at the same path.
  const editableDocuments = new Map<string, string>();
  const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const documentKey = (path: WsPath) => wsPathKey(path, options.caseInsensitive);
  const protectedDocument = (path: WsPath, bytes: Uint8Array) =>
    bytes.length > 0 && editableDocuments.get(documentKey(path)) !== digest(bytes);

  /** One mutation at a time per path. */
  function locked<T>(paths: WsPath[], run: () => Promise<T>): Promise<T> {
    const keys = paths.map((p) => wsPathKey(p, options.caseInsensitive));
    const prior = Promise.all(keys.map((k) => locks.get(k)?.catch(() => {})));
    const next = prior.then(run);
    for (const k of keys) locks.set(k, next);
    void next.finally(() => keys.forEach((k) => locks.get(k) === next && locks.delete(k))).catch(() => {});
    return next;
  }

  async function stat(absolute: string) {
    try {
      return await fs.lstat(absolute);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async function renameWithRetry(from: string, to: string, beforeAttempt?: () => Promise<void>): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      await beforeAttempt?.();
      try {
        await fs.rename(from, to);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        if (!RETRYABLE.has(code) || attempt >= options.renameRetryCount) throw error;
        await sleep(options.renameRetryBackoffMs * 2 ** attempt);
      }
    }
  }

  const tempBeside = (absolute: string) => join(dirname(absolute), `${WRITE_TEMP_PREFIX}${randomUUID()}`);

  /**
   * A file reached through a symlink is read and written at its target, so a
   * save keeps the link a link (a rename onto the link would replace it with a
   * copy) and the mtime check sees the target's changes. `access` has already
   * checked the target is inside the workspace. The watcher reports the
   * target's change as external, which it is to that path.
   */
  async function throughLink(absolute: string): Promise<{ absolute: string; linked: boolean }> {
    const s = await stat(absolute);
    return s?.isSymbolicLink() ? { absolute: await fs.realpath(absolute), linked: true } : { absolute, linked: false };
  }

  // Publish new files without replacing a file created concurrently. Volumes
  // without hard links still support exclusive creation via copyFile.
  async function publishNew(path: WsPath, tmp: string, absolute: string): Promise<FileStat> {
    let s = await fs.lstat(tmp);
    options.watcher.expectSelfChange({ type: 'present', path, mtimeMs: s.mtimeMs, size: s.size });
    try {
      await fs.link(tmp, absolute);
    } catch (error) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await fs.copyFile(tmp, absolute, nodeFs.constants.COPYFILE_EXCL);
      s = await fs.lstat(absolute);
      options.watcher.expectSelfChange({ type: 'present', path, mtimeMs: s.mtimeMs, size: s.size });
    }
    return toFileStat(path, s);
  }

  /** Recheck the target after staging, including after every retry delay. */
  async function atomicWrite(path: WsPath, absolute: string, bytes: Uint8Array, current?: Stats | null, expect = true, mode = current?.mode, mtimeMs?: number): Promise<FileStat> {
    const tmp = tempBeside(absolute);
    let renamed = false;
    try {
      await fs.writeFile(tmp, bytes, { flag: 'wx', ...(mode === undefined ? {} : { mode: mode & 0o777 }) });
      if (!current) {
        if (mtimeMs !== undefined) await fs.utimes(tmp, new Date(), mtimeMs / 1000);
        try {
          return await publishNew(path, tmp, absolute);
        } catch (error) {
          if (current !== null || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          const disk = await stat(absolute);
          throw new WriteConflict(disk && toFileStat(path, disk));
        }
      }
      await fs.chmod(tmp, current.mode & 0o7777);
      const s = await fs.lstat(tmp);
      await renameWithRetry(tmp, absolute, async () => {
        const disk = await stat(absolute);
        if (!disk || !sameVersion(current, disk)) throw new WriteConflict(disk && toFileStat(path, disk));
        if (expect) options.watcher.expectSelfChange({ type: 'present', path, mtimeMs: s.mtimeMs, size: s.size });
      });
      renamed = true;
      return toFileStat(path, s);
    } finally {
      if (!renamed) await fs.unlink(tmp).catch(() => {});
    }
  }

  function failure(error: unknown): Extract<MutationResult, { ok: false; reason: 'exists' | 'notFound' | 'denied' | 'error' }> {
    if (error instanceof AccessError) return { ok: false, reason: /Not found/.test(error.message) ? 'notFound' : 'denied', message: error.message };
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { ok: false, reason: 'notFound', message: String(error) };
    if (code === 'EEXIST') return { ok: false, reason: 'exists' };
    return { ok: false, reason: 'error', message: error instanceof Error ? error.message : String(error) };
  }

  /** A file's bytes for buffer text: UTF-8, or for a Word or RTF document its format, built over the file as it is now. */
  async function encodeFor(path: WsPath, text: string, bom: boolean, original: Uint8Array | null): Promise<Uint8Array> {
    const format = richDocFormat(path);
    if (!format) return encode(text, bom);
    if (original && protectedDocument(path, original)) {
      throw new Error('This document needs a backup before editing. Open the original or save a copy.');
    }
    return (await loadRichDocs()).markdownToRichDoc(format, text, original);
  }

  type MutationWith<T> = (Extract<MutationResult, { ok: true }> & T) | Extract<MutationResult, { ok: false }>;
  async function guard<T = unknown>(run: () => Promise<MutationWith<NoInfer<T>>>): Promise<MutationWith<T>> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof WriteConflict) return { ok: false, reason: 'conflict', disk: error.disk };
      if (error instanceof NoUndo) return { ok: false, reason: 'error', message: error.message, noUndo: true };
      return failure(error);
    }
  }

  const changed = (changes: FileChange[], info?: MutationInfo) => options.onMutated?.(changes, info);

  /**
   * Undoes a failed restore: deletes what it created, children first, then the parent
   * folders it added. Whatever cannot be removed is reported as created, so the
   * scanner still matches the disk.
   */
  async function removeMade(made: { item: WsPath; absolute: string; dir: boolean }[], parents: FileStat[]): Promise<void> {
    const left: FileChange[] = [];
    for (const { absolute, dir } of made) if (dir) await fs.chmod(absolute, 0o700).catch(() => {});
    const remove = async (item: WsPath, absolute: string, dir: boolean) => {
      options.watcher.expectSelfChange({ type: 'absent', path: item });
      try {
        await (dir ? fs.rmdir(absolute) : fs.unlink(absolute));
      } catch {
        const s = await stat(absolute);
        if (s && !ignored(item)) left.push({ type: 'create', stat: toFileStat(item, s) });
      }
    };
    for (const { item, absolute, dir } of [...made].reverse()) await remove(item, absolute, dir);
    for (const parent of [...parents].reverse()) await remove(parent.path, await options.access.resolve(parent.path, 'new'), true);
    if (left.length) changed(left);
  }

  /** Creates missing parent directories and reports each created folder so the scanner tree stays connected. */
  async function ensureParentDirs(path: WsPath, absolute: string): Promise<FileStat[]> {
    const missing: { ws: WsPath; abs: string }[] = [];
    let ws = wsDirname(path);
    let abs = dirname(absolute);
    while (ws) {
      if (await stat(abs)) break;
      missing.push({ ws, abs });
      ws = wsDirname(ws);
      abs = dirname(abs);
    }
    if (!missing.length) return [];
    await fs.mkdir(dirname(absolute), { recursive: true });
    missing.reverse();
    const created: FileStat[] = [];
    for (const dir of missing) {
      const s = await stat(dir.abs);
      if (!s) continue;
      const entry = toFileStat(dir.ws, s);
      if (!ignored(dir.ws)) {
        options.watcher.expectSelfChange({ type: 'present', path: entry.path, mtimeMs: entry.mtimeMs, size: 0 });
        created.push(entry);
      }
    }
    return created;
  }

  /** Lists a folder and its non-ignored, non-symlink descendants so scanner and indexes stay current after folder moves/copies. */
  async function collectTree(rootPath: WsPath, rootAbs: string): Promise<FileStat[]> {
    const rootStat = await stat(rootAbs);
    if (!rootStat) return [];
    const out: FileStat[] = [toFileStat(rootPath, rootStat)];
    if (!rootStat.isDirectory()) return out;
    const stack: { ws: WsPath; abs: string }[] = [{ ws: rootPath, abs: rootAbs }];
    while (stack.length) {
      const dir = stack.pop()!;
      let items: Dirent[];
      try {
        items = await fs.readdir(dir.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of items) {
        if (item.isSymbolicLink() || isWriteTemp(item.name)) continue;
        const childWs = wsJoin(dir.ws, item.name.normalize('NFC'));
        if (ignored(childWs)) continue;
        const childAbs = join(dir.abs, item.name);
        const childStat = await stat(childAbs);
        if (!childStat) continue;
        out.push(toFileStat(childWs, childStat));
        if (childStat.isDirectory()) stack.push({ ws: childWs, abs: childAbs });
      }
    }
    return out;
  }

  return {
    /** Up to `maxBytes` of a text file, cut back to a whole UTF-8 character. */
    async readPreview(path: WsPath, maxBytes: number): Promise<ReadPreviewResult> {
      try {
        const absolute = await options.access.resolve(path);
        const handle = await nodeFs.open(absolute, 'r');
        try {
          const s = await handle.stat();
          if (s.isDirectory()) return { ok: false, reason: 'error', message: 'Is a folder' };
          const buffer = new Uint8Array(Math.min(Math.max(0, Math.floor(maxBytes)), s.size));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          const truncated = bytesRead < s.size;
          const decoded = decode(truncated ? wholeCharacters(buffer.subarray(0, bytesRead)) : buffer.subarray(0, bytesRead));
          if (decoded.kind === 'binary') return { ok: false, reason: 'binary' };
          return { ok: true, text: decoded.text, truncated, mtimeMs: s.mtimeMs };
        } finally {
          await handle.close();
        }
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** A PDF's page sizes, read from its page dictionaries (src/shared/pdf-pages). */
    async pdfPages(path: WsPath): Promise<PdfPagesResult> {
      try {
        const absolute = await options.access.resolve(path);
        const bytes = new Uint8Array(await nodeFs.readFile(absolute));
        // A cut-off stream still gives what it decoded so far.
        const inflate = (data: Uint8Array) => {
          try {
            return new Uint8Array(inflateSync(data, { finishFlush: zlibConstants.Z_SYNC_FLUSH }));
          } catch {
            return null;
          }
        };
        const pages = pdfPageSizes(bytes, inflate);
        return pages ? { ok: true, pages } : { ok: false, reason: 'unreadable' };
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** Reads `[offset, offset + length)` of any file (clamped to 512 KB) for hex, binary, 3D and WASM views. */
    async readBytes(path: WsPath, offset: number, length: number): Promise<ReadBytesResult> {
      try {
        const absolute = await options.access.resolve(path);
        const handle = await nodeFs.open(absolute, 'r');
        try {
          const s = await handle.stat();
          if (s.isDirectory()) return { ok: false, reason: 'error', message: 'Is a folder' };
          const start = Math.min(Math.max(0, Math.floor(offset)), s.size);
          const wanted = Math.min(Math.max(0, Math.floor(length)), 524288, s.size - start);
          const buffer = new Uint8Array(wanted);
          const { bytesRead } = wanted > 0 ? await handle.read(buffer, 0, wanted, start) : { bytesRead: 0 };
          return { ok: true, bytes: buffer.subarray(0, bytesRead), totalSize: s.size, mtimeMs: s.mtimeMs };
        } finally {
          await handle.close();
        }
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** Lists an archive (.zip, .tar, .tgz, .gz) and extracts structured Office/EPUB content when present. */
    async inspectArchive(path: WsPath, entryMaxBytes = 1048576): Promise<InspectArchiveResult> {
      try {
        const absolute = await options.access.resolve(path);
        const bytes = new Uint8Array(await nodeFs.readFile(absolute));
        const rawInflate = (c: Uint8Array) => {
          try {
            return new Uint8Array(inflateRawSync(c));
          } catch {
            return null;
          }
        };
        const gunzip = (c: Uint8Array) => {
          try {
            return new Uint8Array(gunzipSync(c));
          } catch {
            return null;
          }
        };
        const archive = listArchive(bytes, rawInflate, gunzip, basename(path));
        if (!archive) return { ok: false, reason: 'unreadable', message: 'Not a supported archive or container' };

        const ext = extensionOf(path) ?? '';
        const textDec = new TextDecoder('utf-8', { fatal: false });
        const office = parseOfficeContainer(
          ext,
          (entry) => {
            const raw = extractArchiveEntry(bytes, entry, entryMaxBytes * 4, rawInflate, gunzip);
            return raw ? textDec.decode(raw) : null;
          },
          () => archive.entries.filter((e) => !e.isDir).map((e) => e.path),
          basename(path),
        );
        return { ok: true, archive, office };
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** Extracts a single entry from an archive up to `maxBytes`. */
    async readArchiveEntry(path: WsPath, entryPath: string, maxBytes = 1048576): Promise<ReadArchiveEntryResult> {
      try {
        const absolute = await options.access.resolve(path);
        const bytes = new Uint8Array(await nodeFs.readFile(absolute));
        const rawInflate = (c: Uint8Array) => {
          try {
            return new Uint8Array(inflateRawSync(c));
          } catch {
            return null;
          }
        };
        const gunzip = (c: Uint8Array) => {
          try {
            return new Uint8Array(gunzipSync(c));
          } catch {
            return null;
          }
        };
        const listing = listArchive(bytes, rawInflate, gunzip, basename(path));
        const meta = listing?.entries.find((e) => e.path === entryPath.replace(/^\/+/, ''));
        if (meta && meta.uncompressedSize > maxBytes) return { ok: false, reason: 'tooLarge', message: 'Entry exceeds preview size limit' };
        const extracted = extractArchiveEntry(bytes, entryPath, maxBytes, rawInflate, gunzip);
        if (!extracted) return { ok: false, reason: 'unreadable', message: 'Could not extract entry' };
        const decoded = decode(extracted);
        return decoded.kind === 'binary'
          ? { ok: true, kind: 'binary', bytes: extracted }
          : { ok: true, kind: 'text', text: decoded.text, bytes: extracted };
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** Inspects a SQLite 3 database file in strict read-only mode using `node:sqlite`. */
    async inspectSqlite(path: WsPath): Promise<InspectSqliteResult> {
      try {
        const absolute = await options.access.resolve(path);
        const s = await nodeFs.stat(absolute);
        if (s.isDirectory()) return { ok: false, reason: 'error', message: 'Is a folder' };
        const sqlite = (await import('node:sqlite')) as {
          DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => {
            prepare(sql: string): { all(...params: unknown[]): Record<string, unknown>[]; get(...params: unknown[]): Record<string, unknown> | undefined };
            close(): void;
          };
        };
        const db = new sqlite.DatabaseSync(absolute, { readOnly: true });
        try {
          const master = db
            .prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
            .all();
          const tables: SqliteTableSummary[] = master.map((row) => {
            const name = String(row.name ?? '');
            const escaped = `"${name.replace(/"/g, '""')}"`;
            const cols = db.prepare(`PRAGMA table_info(${escaped})`).all().map((c) => ({
              name: String(c.name ?? ''),
              type: String(c.type ?? 'ANY'),
              notNull: Boolean(c.notnull),
              pk: Number(c.pk ?? 0) > 0,
            }));
            let rowCount: number;
            try {
              const cnt = db.prepare(`SELECT COUNT(*) AS n FROM ${escaped}`).get();
              rowCount = Number(cnt?.n ?? 0);
            } catch {
              rowCount = 0;
            }
            return {
              name,
              kind: row.type === 'view' ? 'view' : 'table',
              rowCount,
              sql: String(row.sql ?? ''),
              columns: cols,
            };
          });
          return { ok: true, tables, sizeBytes: s.size };
        } finally {
          db.close();
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (/not a database|file is encrypted/i.test(msg)) return { ok: false, reason: 'unreadable', message: msg };
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    /** Runs a read-only SQL query against a SQLite 3 database file (`node:sqlite` `{ readOnly: true }`). */
    async querySqlite(path: WsPath, sql: string, maxRows = 500): Promise<QuerySqliteResult> {
      const trimmed = sql.trim();
      if (!/^(?:SELECT|WITH|PRAGMA|EXPLAIN|VALUES)\b/i.test(trimmed)) {
        return { ok: false, reason: 'denied', message: 'Only read-only SELECT, WITH, PRAGMA, and EXPLAIN queries are permitted.' };
      }
      try {
        const absolute = await options.access.resolve(path);
        const sqlite = (await import('node:sqlite')) as {
          DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => {
            prepare(q: string): { all(): Record<string, unknown>[]; columns?(): { name: string }[] };
            close(): void;
          };
        };
        const t0 = performance.now();
        const db = new sqlite.DatabaseSync(absolute, { readOnly: true });
        try {
          const stmt = db.prepare(trimmed);
          const rawRows = stmt.all();
          const durationMs = Math.round((performance.now() - t0) * 100) / 100;
          const cap = Math.min(Math.max(1, Math.floor(maxRows)), 5000);
          const truncated = rawRows.length > cap;
          const sliced = rawRows.slice(0, cap);
          const colNames =
            typeof stmt.columns === 'function'
              ? stmt.columns().map((c) => c.name)
              : sliced[0]
                ? Object.keys(sliced[0])
                : [];
          const rows = sliced.map((r) =>
            colNames.map((col) => {
              const v = r[col];
              if (v === null || v === undefined) return 'NULL';
              if (v instanceof Uint8Array) return `<BLOB ${v.byteLength}B>`;
              return String(v);
            }),
          );
          return { ok: true, columns: colNames, rows, durationMs, truncated };
        } finally {
          db.close();
        }
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    async readText(path: WsPath): Promise<ReadTextResult> {
      try {
        const { absolute } = await throughLink(await options.access.resolve(path));
        // Re-read if the file changed between stat and read, so mtime always matches the text.
        for (let attempt = 0; ; attempt++) {
          const before = await fs.lstat(absolute);
          if (before.isDirectory()) return { ok: false, reason: 'error', message: 'Is a folder' };
          const bytes = await fs.readFile(absolute);
          const after = await fs.lstat(absolute);
          if (!sameVersion(before, after)) {
            if (attempt === 0) continue;
            return { ok: false, reason: 'error', message: 'The file keeps changing. Try opening it again.' };
          }
          const format = richDocFormat(path);
          if (format) {
            // A Word or RTF document reads as Markdown; writeText converts it back.
            const text = (await loadRichDocs()).richDocToMarkdown(format, new Uint8Array(bytes));
            if (text === null) return { ok: false, reason: 'binary' };
            return { ok: true, content: {
              path, text, bom: false, eol: 'lf', size: after.size, mtimeMs: after.mtimeMs, contentHash: digest(bytes),
              ...(protectedDocument(path, bytes) ? { readOnly: 'original' as const } : {}),
            } };
          }
          const decoded = decode(bytes);
          if (decoded.kind === 'binary') return { ok: false, reason: 'binary' };
          return {
            ok: true,
            content: {
              path,
              text: decoded.text,
              contentHash: digest(bytes),
              bom: decoded.bom,
              eol: decoded.eol,
              size: after.size,
              mtimeMs: after.mtimeMs,
              ...(after.size > options.textSizeLimitBytes ? { readOnly: 'tooLarge' as const } : {}),
            },
          };
        }
      } catch (error) {
        const f = failure(error);
        return { ok: false, reason: f.reason === 'exists' ? 'error' : f.reason, ...(f.message ? { message: f.message } : {}) };
      }
    },

    backUpDocument(path: WsPath, backup: WsPath, expectedMtimeMs: number): Promise<MutationResult> {
      return locked([path, backup], () =>
        guard(async () => {
          if (!richDocFormat(path) || richDocFormat(path) !== richDocFormat(backup)) {
            return { ok: false, reason: 'denied', message: 'Choose a backup with the same document format.' };
          }
          const { absolute } = await throughLink(await options.access.resolve(path));
          const target = await options.access.resolve(backup, 'new');
          const before = await fs.lstat(absolute);
          if (before.mtimeMs !== expectedMtimeMs) throw new WriteConflict(toFileStat(path, before));
          if (await stat(target)) return { ok: false, reason: 'exists' };
          const bytes = await fs.readFile(absolute);
          const result = await atomicWrite(backup, target, bytes, undefined, true, before.mode);
          changed([{ type: 'create', stat: result }]);
          if (!bytes.equals(await fs.readFile(target))) throw new Error('The backup could not be verified. The original is unchanged.');
          const after = await stat(absolute);
          if (!after || !sameVersion(before, after)) throw new WriteConflict(after && toFileStat(path, after));
          editableDocuments.set(documentKey(path), digest(bytes));
          return { ok: true, stat: result };
        }),
      );
    },

    /** Exact bytes from a paired folder, never converted through a text editor. */
    syncFile(path: WsPath, bytes: Uint8Array, expected: string | null): Promise<MutationResult> {
      return locked([path], () => guard(async () => {
        const absolute = await options.access.resolve(path, 'new');
        const current = await stat(absolute);
        if (current ? !current.isFile() || !expected || digest(await fs.readFile(absolute)) !== expected : expected !== null) {
          throw new WriteConflict(current && toFileStat(path, current));
        }
        if (current) await hooks.beforeOverwrite(path);
        const parents = current ? [] : await ensureParentDirs(path, absolute);
        const result = await atomicWrite(path, absolute, bytes, current);
        options.onSynced?.([
          ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
          { type: current ? 'update' : 'create', stat: result },
        ]);
        return { ok: true, stat: result };
      }));
    },

    /** `meta.editor`: the renderer's own save of a buffer (`fs:writeText`), not a main-process writer. */
    writeText(request: WriteTextRequest, meta?: { editor?: boolean }): Promise<MutationResult> {
      const { path } = request;
      return locked([path], () =>
        guard(async () => {
          const { absolute, linked } = await throughLink(await options.access.resolve(path, 'new'));
          const current = await stat(absolute);
          const conflict =
            request.expectedMtimeMs === null ? current !== null : current === null || current.mtimeMs !== request.expectedMtimeMs;
          if (conflict) return { ok: false, reason: 'conflict', disk: current ? toFileStat(path, current) : null };
          if (current?.isDirectory()) return { ok: false, reason: 'error', message: 'Is a folder' };
          const original = current && (request.expectedHash || richDocFormat(path)) ? await fs.readFile(absolute) : null;
          if (original && request.expectedHash && digest(original) !== request.expectedHash) {
            throw new WriteConflict(toFileStat(path, current!));
          }
          const bytes = await encodeFor(path, request.text, request.bom, original);
          let parents: FileStat[] = [];
          if (current) await hooks.beforeOverwrite(path);
          else parents = await ensureParentDirs(path, absolute);
          const s = await atomicWrite(path, absolute, bytes, current, !linked);
          const contentHash = digest(bytes);
          if (richDocFormat(path)) editableDocuments.set(documentKey(path), contentHash);
          await hooks.afterWrite(path, request.text, request.source ?? 'app');
          changed([
            ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
            { type: current ? 'update' : 'create', stat: s },
          ], meta?.editor ? { editorSave: { path, hash: contentHash } } : undefined);
          return { ok: true, stat: s, contentHash };
        }),
      );
    },

    /** Publish dropped bytes or a native file exclusively, without converting binary content to text. */
    importFile(path: WsPath, source: string | Uint8Array): Promise<MutationResult> {
      return locked([path], () => guard(async () => {
        const target = await options.access.resolve(path, 'new');
        if (await stat(target)) return { ok: false, reason: 'exists' };
        const tmp = tempBeside(target);
        try {
          if (typeof source === 'string') await fs.copyFile(source, tmp, nodeFs.constants.COPYFILE_EXCL);
          else await fs.writeFile(tmp, source, { flag: 'wx' });
          const result = await publishNew(path, tmp, target);
          changed([{ type: 'create', stat: result }]);
          return { ok: true, stat: result };
        } finally {
          await fs.unlink(tmp).catch(() => {});
        }
      }));
    },

    createFile(path: WsPath, text: string): Promise<MutationResult> {
      return locked([path], () =>
        guard(async () => {
          const absolute = await options.access.resolve(path, 'new');
          if (await stat(absolute)) return { ok: false, reason: 'exists' };
          const parents = await ensureParentDirs(path, absolute);
          const bytes = await encodeFor(path, text, false, null);
          const s = await atomicWrite(path, absolute, bytes);
          if (richDocFormat(path)) editableDocuments.set(documentKey(path), digest(bytes));
          await hooks.afterWrite(path, text, 'app');
          changed([
            ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
            { type: 'create', stat: s },
          ]);
          return { ok: true, stat: s };
        }),
      );
    },

    createFolder(path: WsPath, sync = false): Promise<MutationResult> {
      return locked([path], () =>
        guard(async () => {
          const absolute = await options.access.resolve(path, 'new');
          if (await stat(absolute)) return { ok: false, reason: 'exists' };
          const parents = sync ? await ensureParentDirs(path, absolute) : [];
          await fs.mkdir(absolute);
          const s = toFileStat(path, (await stat(absolute))!);
          options.watcher.expectSelfChange({ type: 'present', path, mtimeMs: s.mtimeMs, size: 0 });
          (sync ? options.onSynced : changed)?.([...parents, s].map(stat => ({ type: 'create', stat })));
          return { ok: true, stat: s };
        }),
      );
    },

    copy(from: WsPath, to: WsPath): Promise<MutationResult> {
      return locked([from, to], () =>
        guard(async () => {
          const source = await options.access.resolve(from);
          const target = await options.access.resolve(to, 'new');
          if (await stat(target)) return { ok: false, reason: 'exists' };
          const s = await fs.lstat(source);
          const parents = await ensureParentDirs(to, target);
          if (s.isDirectory()) {
            await fs.cp(source, target, { recursive: true, errorOnExist: true, force: false });
            const entries = await collectTree(to, target);
            for (const entry of entries) {
              options.watcher.expectSelfChange({ type: 'present', path: entry.path, mtimeMs: entry.mtimeMs, size: entry.size });
            }
            const result = entries[0] ?? toFileStat(to, (await stat(target))!);
            changed([
              ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
              ...entries.map((entry) => ({ type: 'create' as const, stat: entry })),
            ]);
            return { ok: true, stat: result };
          }
          const tmp = tempBeside(target);
          try {
            await fs.copyFile(source, tmp, nodeFs.constants.COPYFILE_EXCL);
            const result = await publishNew(to, tmp, target);
            changed([
              ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
              { type: 'create', stat: result },
            ]);
            return { ok: true, stat: result };
          } finally {
            await fs.unlink(tmp).catch(() => {});
          }
        }),
      );
    },

    move({ from, to }: MoveRequest): Promise<MutationResult> {
      return locked([from, to], () =>
        guard(async () => {
          const source = await options.access.resolve(from);
          const target = await options.access.resolve(to, 'new');
          const caseOnly = from !== to && wsPathKey(from, options.caseInsensitive) === wsPathKey(to, options.caseInsensitive);
          if (!caseOnly && (await stat(target))) return { ok: false, reason: 'exists' };
          const s = await fs.lstat(source);
          const before = s.isDirectory() ? await collectTree(from, source) : [toFileStat(from, s)];
          for (const entry of before) {
            const destPath = (to + entry.path.slice(from.length)) as WsPath;
            if (!caseOnly) options.watcher.expectSelfChange({ type: 'absent', path: entry.path });
            options.watcher.expectSelfChange({ type: 'present', path: destPath, mtimeMs: entry.mtimeMs, size: entry.size });
          }
          const parents = await ensureParentDirs(to, target);
          if (caseOnly) {
            // The file system treats both names as one file; go through a temp name so the case change lands.
            const tmp = tempBeside(source);
            await renameWithRetry(source, tmp);
            await renameWithRetry(tmp, target);
          } else {
            await renameWithRetry(source, target);
          }
          await hooks.afterMove(from, to);
          const moved = s.isDirectory() ? await collectTree(to, target) : [toFileStat(to, s)];
          const result = moved[0] ?? toFileStat(to, s);
          changed([
            ...parents.map((parent) => ({ type: 'create' as const, stat: parent })),
            ...(caseOnly ? [] : [{ type: 'delete' as const, path: from }]),
            ...moved.map((entry) => ({ type: 'create' as const, stat: entry })),
          ]);
          return { ok: true, stat: result };
        }),
      );
    },

    /** Never recursively remove a directory that may have acquired new or excluded children. */
    syncRemoveEmpty(path: WsPath): Promise<MutationResult> {
      return locked([path], () => guard(async () => {
        const absolute = await options.access.resolve(path);
        const s = await fs.lstat(absolute);
        if (!s.isDirectory()) throw new WriteConflict(toFileStat(path, s));
        options.watcher.expectSelfChange({ type: 'absent', path });
        await nodeFs.rmdir(absolute);
        options.onSynced?.([{ type: 'delete', path }]);
        return { ok: true, stat: toFileStat(path, s) };
      }));
    },

    /** Keep an exact snapshot for tree Undo. Redo checks the whole subtree, including ignored names. */
    trashForUndo(path: WsPath, maxBytes: number, expected?: TrashSnapshot) {
      return locked([path], () => guard<{ snapshot: TrashSnapshot }>(async () => {
        if (!path || toWsPath(path) !== path) throw new Error('Choose a file or folder inside the workspace.');
        const snapshot: TrashSnapshot = { path, entries: new Map(), size: 0 };
        const versions = new Map<string, Stats>();
        const capture = async (item: WsPath) => {
          const absolute = await options.access.resolve(item);
          const s = await fs.lstat(absolute);
          if (!s.isFile() && !s.isDirectory()) throw new NoUndo('Undo cannot restore links or special files.');
          const prior = expected?.entries.get(item);
          if (expected && (!prior || prior.mtimeMs !== s.mtimeMs || prior.mode !== s.mode || (prior.bytes === null) !== s.isDirectory())) {
            throw new WriteConflict(toFileStat(item, s));
          }
          // Charge metadata even for empty files and folders to bound wide trees.
          snapshot.size += (s.isFile() ? s.size : 0) + 512 + item.length * 2;
          if (snapshot.size > maxBytes) throw new NoUndo('This item is too large for Undo.');
          const bytes = s.isFile() ? await fs.readFile(absolute) : null;
          if (bytes && (bytes.length !== s.size || (prior?.bytes && !bytes.equals(prior.bytes)))) throw new WriteConflict(toFileStat(item, s));
          versions.set(absolute, s);
          snapshot.entries.set(item, { mode: s.mode, mtimeMs: s.mtimeMs, bytes: prior?.bytes ?? bytes });
          if (s.isDirectory()) {
            for (const name of await fs.readdir(absolute)) {
              const child = wsJoin(item, name);
              if (name.includes('\\') || isWriteTemp(name) || snapshot.entries.has(child)) throw new Error('Cannot safely undo deletion of this folder.');
              await capture(child);
            }
          }
        };
        await capture(path);
        if (expected && expected.entries.size !== snapshot.entries.size) throw new WriteConflict(null);
        await hooks.beforeDelete(path);
        // A save or a new child during History recording must stay on disk.
        for (const [absolute, before] of versions) {
          if (!sameVersion(before, await fs.lstat(absolute))) throw new WriteConflict(null);
        }
        const absolute = await options.access.resolve(path);
        for (const item of snapshot.entries.keys()) options.watcher.expectSelfChange({ type: 'absent', path: item });
        await options.trash(absolute);
        changed([{ type: 'delete', path }]);
        return { ok: true, stat: toFileStat(path, versions.get(absolute)!), snapshot };
      }));
    },

    /**
     * Recreate only missing entries, using exclusive creation for every file and folder.
     * Folders are created writable and get their saved permissions last, so a read-only
     * folder can be refilled. A failure removes what this attempt made, so it can be retried.
     */
    restoreTrash(snapshot: TrashSnapshot) {
      const { path, entries } = snapshot;
      return locked([...entries.keys()], () => guard<{ restored: Map<WsPath, FileStat> }>(async () => {
        const target = await options.access.resolve(path, 'new');
        if (await stat(target)) return { ok: false, reason: 'exists' };
        const parents = await ensureParentDirs(path, target);
        const restored = new Map<WsPath, FileStat>();
        // What this attempt created, parents before children.
        const made: { item: WsPath; absolute: string; dir: boolean }[] = [];
        let done = false;
        try {
          for (const [item, entry] of entries) {
            const absolute = await options.access.resolve(item, 'new');
            if (entry.bytes === null) {
              await fs.mkdir(absolute, { mode: 0o700 });
              made.push({ item, absolute, dir: true });
            } else {
              const file = await atomicWrite(item, absolute, entry.bytes, null, true, entry.mode, entry.mtimeMs);
              made.push({ item, absolute, dir: false });
              restored.set(item, file);
              if (!ignored(item) && file.size <= options.textSizeLimitBytes) {
                const read = await this.readText(item);
                if (read.ok) await hooks.afterWrite(item, read.content.text, 'restore');
              }
            }
          }
          // Deepest first: a folder made read-only would refuse later changes inside it.
          for (const { item, absolute, dir } of [...made].reverse()) {
            if (!dir) continue;
            const mode = entries.get(item)!.mode & 0o777;
            if (mode !== 0o700) await fs.chmod(absolute, mode);
          }
          // Creating children changes directory timestamps.
          for (const { item, absolute, dir } of made) {
            if (!dir) continue;
            const folder = toFileStat(item, await fs.lstat(absolute));
            restored.set(item, folder);
            options.watcher.expectSelfChange({ type: 'present', path: item, mtimeMs: folder.mtimeMs, size: 0 });
          }
          done = true;
          return { ok: true, stat: restored.get(path)!, restored };
        } finally {
          if (done) {
            changed([...parents, ...restored.values()].filter((s) => !ignored(s.path)).map((stat) => ({ type: 'create', stat })));
          } else {
            await removeMade(made, parents);
          }
        }
      }));
    },

    trash(path: WsPath, expectedHash?: string, sync = false): Promise<MutationResult> {
      return locked([path], () =>
        guard(async () => {
          const absolute = await options.access.resolve(path);
          const s = await fs.lstat(absolute);
          if (expectedHash !== undefined && (!s.isFile() || digest(await fs.readFile(absolute)) !== expectedHash)) {
            throw new WriteConflict(toFileStat(path, s));
          }
          await hooks.beforeDelete(path);
          if (expectedHash !== undefined && !sameVersion(s, await fs.lstat(absolute))) {
            throw new WriteConflict(toFileStat(path, s));
          }
          options.watcher.expectSelfChange({ type: 'absent', path });
          await options.trash(absolute);
          (sync ? options.onSynced : changed)?.([{ type: 'delete', path }]);
          return { ok: true, stat: toFileStat(path, s) };
        }),
      );
    },
  };
}

/** Drops a UTF-8 sequence cut off at the end, so a prefix of a file still decodes. */
export function wholeCharacters(bytes: Uint8Array): Uint8Array {
  let i = bytes.length;
  while (i > 0 && bytes.length - i < 3 && (bytes[i - 1]! & 0xc0) === 0x80) i--;
  if (i === 0) return bytes;
  const lead = bytes[i - 1]!;
  const needed = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return bytes.length - (i - 1) < needed ? bytes.subarray(0, i - 1) : bytes;
}
