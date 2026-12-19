import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { appendFile, lstat, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DeletedFile, HistoryEntry, HistorySource } from '../../contracts/history';
import type { WsPath, WsPathKey } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import type { ScanConsumer, ScannedEntry } from '../../contracts/workspace-scanner';
import type { MutationHooks, WriteSource } from '../../contracts/write-path';
import { type IgnoreMatcher, isWriteTemp } from '../../shared/ignore';
import { decode } from '../../shared/text-codec';
import { loadRichDocs, richDocFormat } from '../rich-docs/format';
import { wsIsWithin, wsJoin, wsPathKey } from '../../shared/workspace-path';
import { entryLine, isHash, parseLog, parseSnapshot, pathLine, serializeLog, serializeSnapshot } from './log';

/**
 * Block: history (main). Local file history (VISION Clarification 6):
 * content-addressed blobs and one JSONL log per file under
 * `history/<workspace-id>/` in app data. Implements write-path's
 * `MutationHooks`, records external changes from the watcher, and seeds a
 * baseline from the workspace-scanner pass.
 *
 * Every read or change of the in-memory index runs on one serial queue, so a
 * hook, a watcher batch, and a seeding chunk never interleave halfway.
 */
export interface HistoryOptions {
  /** `history/<workspace-id>` in app data. */
  dir: string;
  access: { resolve(path: WsPath, mode?: 'existing' | 'new'): Promise<string> };
  caseInsensitive: boolean;
  ignored: IgnoreMatcher;
  textSizeLimitBytes: number;
  sessionIdleMs: number;
  sessionIntervalMs: number;
  /** Unique blob bytes; `setMaxBytes` changes it while the workspace is open. */
  maxBytes: number;
  /**
   * The index load waits for this (app-shell's first paint, in the app), so it
   * never competes with startup. Single logs still load on demand before it.
   */
  loadAfter?: Promise<unknown>;
  now?: () => number;
  onChanged?: (path: WsPath) => void;
}

export interface History {
  hooks: MutationHooks;
  consumer: ScanConsumer;
  recordExternal(changes: readonly FileChange[]): Promise<void>;
  /** A buffer read the file: the open local-unsaved session ends (its buffer may have reloaded). */
  noteRead(path: WsPath): void;
  /** Applies a new size cap at once, evicting oldest entries if the history is over it. */
  setMaxBytes(bytes: number): Promise<void>;
  list(path: WsPath): Promise<HistoryEntry[]>;
  readBlob(hash: string): Promise<string | null>;
  listDeleted(): Promise<DeletedFile[]>;
  recordLocalUnsaved(path: WsPath, text: string): Promise<HistoryEntry>;
  /** Resolves when the index load, seeding, retention, and blob sweep have run. */
  readonly ready: Promise<void>;
  close(): Promise<void>;
}

interface Log {
  name: string;
  path: WsPath;
  entries: HistoryEntry[];
}

/** The open coalescing session of one file for one source class (`app` or `local-unsaved`). */
interface Session {
  entry: HistoryEntry;
  startedAt: number;
  lastAt: number;
}

interface Pending {
  path: WsPath;
  hash: string;
  text: string;
}

/** Logs read per queued chunk while loading the index. Small, so a renderer read never queues behind many. */
const LOAD_CHUNK = 4;
/** Files recorded per queued chunk while seeding. */
const SEED_CHUNK = 32;
/** Sources that end an open local-unsaved session: the buffer's text no longer descends from it. */
const ENDS_UNSAVED = new Set<HistorySource>(['app', 'restore', 'delete', 'initial']);

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/**
 * The newest entry that describes the file on disk. A `local-unsaved` snapshot
 * is buffer text that never reached the disk, so it is skipped; a `delete`
 * marker describes absence, so nothing on disk matches it.
 */
function newestOnDisk(log: Log | undefined): HistoryEntry | undefined {
  if (!log) return undefined;
  for (let i = log.entries.length - 1; i >= 0; i--) {
    const e = log.entries[i]!;
    if (e.source === 'delete') return undefined;
    if (e.source !== 'local-unsaved') return e;
  }
  return undefined;
}
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export function createHistory(options: HistoryOptions): History {
  const now = options.now ?? Date.now;
  const blobDir = join(options.dir, 'blobs');
  const logDir = join(options.dir, 'log');
  const snapshotFile = join(options.dir, 'index.json');
  const dirtyFile = join(options.dir, 'index.dirty');
  const key = (path: WsPath): WsPathKey => wsPathKey(path, options.caseInsensitive);
  const logName = (path: WsPath) => sha256(key(path));

  const logs = new Map<string, Log>();
  const blobs = new Map<string, { size: number; refs: number }>();
  let totalBytes = 0;
  let indexed = false;
  let closed = false;
  const appSessions = new Map<WsPathKey, Session>();
  const unsavedSessions = new Map<WsPathKey, Session>();
  /** Paths recorded or deleted this session: seeding never overwrites what happened after the scan. */
  const touched = new Set<WsPathKey>();
  const pending = new Map<WsPathKey, Pending>();
  /** Logs renamed or removed before the index loaded: a snapshot entry under that name is stale. */
  const gone = new Set<string>();
  /** True while `index.json` describes every log exactly. */
  let snapshotValid = false;

  /** Folders exist and the snapshot's state is known before any queued work runs. */
  const startup = (async () => {
    await mkdir(blobDir, { recursive: true });
    await mkdir(logDir, { recursive: true });
    const [snapshot, dirty] = await Promise.all([exists(snapshotFile), exists(dirtyFile)]);
    snapshotValid = snapshot && !dirty;
    return { trusted: snapshotValid };
  })();

  let queue: Promise<unknown> = startup.catch(() => {});
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  const changed = (path: WsPath) => options.onChanged?.(path);
  const logFile = (name: string) => join(logDir, `${name}.jsonl`);
  const blobFile = (hash: string) => join(blobDir, hash);

  // ---- index ------------------------------------------------------------

  /**
   * Before the first log change after a snapshot, the dirty marker goes down,
   * so a crash before the next snapshot makes the next open read every log.
   */
  async function markDirty() {
    if (!snapshotValid) return;
    snapshotValid = false;
    await writeFile(dirtyFile, '');
  }

  async function appendLog(name: string, text: string) {
    await markDirty();
    await appendFile(logFile(name), text);
  }

  async function removeLogFile(name: string) {
    await markDirty();
    if (!indexed) gone.add(name);
    await unlink(logFile(name)).catch(() => {});
  }

  async function renameLogFile(from: string, to: string) {
    await markDirty();
    if (!indexed) gone.add(from);
    await rename(logFile(from), logFile(to));
  }

  /** Writes `index.json` and lifts the dirty marker. Queue only. */
  async function writeSnapshot() {
    if (!indexed || snapshotValid) return;
    const tmp = `${snapshotFile}.${process.pid}.tmp`;
    await writeFile(tmp, serializeSnapshot(logs.values()));
    await rename(tmp, snapshotFile);
    await unlink(dirtyFile).catch(() => {});
    snapshotValid = true;
  }

  function addRefs(entries: readonly HistoryEntry[]) {
    for (const e of entries) {
      const b = blobs.get(e.hash);
      if (b) b.refs++;
      else {
        blobs.set(e.hash, { size: e.size, refs: 1 });
        totalBytes += e.size;
      }
    }
  }

  /**
   * Drops references; blobs nobody references any more are deleted. Until the
   * whole index is loaded a log not read yet may share the blob, so deletion
   * waits for the sweep after seeding.
   */
  async function dropRefs(entries: readonly HistoryEntry[]) {
    for (const e of entries) {
      const b = blobs.get(e.hash);
      if (!b || --b.refs > 0) continue;
      blobs.delete(e.hash);
      totalBytes -= b.size;
      if (indexed) await unlink(blobFile(e.hash)).catch(() => {});
    }
  }

  async function readLog(name: string): Promise<Log | null> {
    let text: string;
    try {
      text = await readFile(logFile(name), 'utf8');
    } catch {
      return null;
    }
    const parsed = parseLog(text);
    if (!parsed.path) return null;
    return { name, path: parsed.path, entries: parsed.entries };
  }

  /** The log for a path, read from disk on first use until the whole index is loaded. Queue only. */
  async function findLog(path: WsPath): Promise<Log | undefined> {
    const name = logName(path);
    const cached = logs.get(name);
    if (cached || indexed) return cached;
    const log = await readLog(name);
    if (!log) return undefined;
    logs.set(name, log);
    addRefs(log.entries);
    return log;
  }

  /** Adds a log read from disk or the snapshot, unless the session already holds a newer copy. */
  function adopt(log: Log) {
    if (logs.has(log.name) || gone.has(log.name)) return;
    logs.set(log.name, log);
    addRefs(log.entries);
  }

  const ready = (async () => {
    const { trusted } = await startup;
    await options.loadAfter;
    // Fast path: one file. Logs read on demand since startup are fresher and win.
    const snapshot = trusted ? parseSnapshot(await readFile(snapshotFile, 'utf8').catch(() => '')) : null;
    if (snapshot) {
      await serial(async () => snapshot.forEach(adopt));
      indexed = true;
      return;
    }
    const names = (await readdir(logDir)).filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -'.jsonl'.length));
    for (let i = 0; i < names.length && !closed; i += LOAD_CHUNK) {
      const chunk = names.slice(i, i + LOAD_CHUNK);
      await serial(async () => {
        const read = await Promise.all(chunk.filter((n) => !logs.has(n)).map(readLog));
        for (const log of read) if (log) adopt(log);
      });
      await nextTurn();
    }
    indexed = true;
  })();
  const indexReady = ready.catch((error: unknown) => console.error('history: index load failed', error));

  // ---- persistence ------------------------------------------------------

  async function writeBlob(hash: string, bytes: Uint8Array) {
    if (blobs.has(hash)) return;
    const tmp = `${blobFile(hash)}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, blobFile(hash));
  }

  async function rewriteLog(log: Log) {
    if (log.entries.length === 0) {
      logs.delete(log.name);
      await removeLogFile(log.name);
      return;
    }
    await markDirty();
    const tmp = `${logFile(log.name)}.${process.pid}.tmp`;
    await writeFile(tmp, serializeLog(log.path, log.entries));
    await rename(tmp, logFile(log.name));
  }

  let maxBytes = options.maxBytes;

  /**
   * What the size cap never evicts from a file that still exists: its newest
   * entry, its newest on-disk version, and an unsaved draft that no save or
   * restore has replaced. A deleted file keeps nothing back: its versions,
   * the `delete` entry last, go oldest first like everything else.
   */
  function protectedEntries(log: Log): Set<HistoryEntry> {
    const newest = log.entries.at(-1);
    if (!newest || newest.source === 'delete') return new Set();
    const keep = new Set([newest]);
    const disk = log.entries.findLast((e) => e.source !== 'local-unsaved');
    if (disk) keep.add(disk);
    const draft = log.entries.findLast((e) => e.source === 'local-unsaved' || e.source === 'app' || e.source === 'restore');
    if (draft?.source === 'local-unsaved') keep.add(draft);
    return keep;
  }

  /** Evicts the oldest entries across all files until under `maxBytes`, skipping protected ones. Age alone never removes anything. */
  async function enforceCap() {
    // Before the whole index is loaded, the oldest entries are not known yet.
    if (!indexed || totalBytes <= maxBytes) return;
    const candidates: { log: Log; entry: HistoryEntry }[] = [];
    for (const log of logs.values()) {
      const keep = protectedEntries(log);
      for (const entry of log.entries) if (!keep.has(entry)) candidates.push({ log, entry });
    }
    candidates.sort((a, b) => a.entry.time - b.entry.time);
    const touchedLogs = new Set<Log>();
    const dropped: HistoryEntry[] = [];
    let projected = totalBytes;
    const refs = new Map<string, number>();
    for (const { log, entry } of candidates) {
      if (projected <= maxBytes) break;
      log.entries = log.entries.filter((e) => e !== entry);
      touchedLogs.add(log);
      dropped.push(entry);
      const left = (refs.get(entry.hash) ?? blobs.get(entry.hash)?.refs ?? 0) - 1;
      refs.set(entry.hash, left);
      if (left === 0) projected -= entry.size;
    }
    for (const log of touchedLogs) {
      await rewriteLog(log);
      changed(log.path);
    }
    await dropRefs(dropped);
  }

  // ---- recording --------------------------------------------------------

  function encodeText(text: string) {
    return new TextEncoder().encode(text);
  }

  /**
   * Records `text` for `path`. `app` and `local-unsaved` coalesce into the
   * open session of their kind (VISION Clarification 6, "Coalescing"): while
   * writes keep coming within `sessionIdleMs`, each one replaces the session's
   * open version until `sessionIntervalMs` has passed since that version
   * started; then the next write starts a new one. So a session keeps its
   * starting version, at most one version per interval, and always its latest
   * text. Other sources skip content equal to the newest on-disk entry, except
   * `delete` and `restore`, which always append. Queue only.
   */
  async function record(path: WsPath, text: string, source: HistorySource, knownHash?: string): Promise<HistoryEntry | null> {
    const bytes = encodeText(text);
    if (bytes.length > options.textSizeLimitBytes) return null;
    const hash = knownHash ?? sha256(bytes);
    const k = key(path);
    touched.add(k);
    const t = now();
    let log = await findLog(path);
    const onDisk = newestOnDisk(log);

    const coalesced = source === 'app' || source === 'local-unsaved';
    const sessions = source === 'app' ? appSessions : unsavedSessions;
    const session = coalesced ? sessions.get(k) : undefined;
    let open = false;
    if (session && log && t - session.lastAt <= options.sessionIdleMs && t - session.startedAt < options.sessionIntervalMs) {
      const at = log.entries.indexOf(session.entry);
      if (source === 'app') open = at === log.entries.length - 1;
      else open = at >= 0 && !log.entries.slice(at + 1).some((e) => ENDS_UNSAVED.has(e.source));
    }
    if (open && session!.entry.hash === hash) {
      session!.lastAt = t;
      return session!.entry;
    }
    if (!open && source !== 'delete' && source !== 'restore' && onDisk?.hash === hash) {
      if (coalesced) sessions.delete(k);
      return onDisk;
    }

    const entry: HistoryEntry = { time: t, hash, source, size: bytes.length };
    await writeBlob(hash, bytes);
    addRefs([entry]);
    if (!log) {
      log = { name: logName(path), path, entries: [entry] };
      logs.set(log.name, log);
      await appendLog(log.name, pathLine(path) + entryLine(entry));
    } else if (open) {
      const replaced = session!.entry;
      log.entries = [...log.entries.filter((e) => e !== replaced), entry];
      await rewriteLog(log);
      await dropRefs([replaced]);
    } else {
      log.entries.push(entry);
      await appendLog(log.name, entryLine(entry));
    }
    if (coalesced) sessions.set(k, open ? { entry, startedAt: session!.startedAt, lastAt: t } : { entry, startedAt: t, lastAt: t });
    if (source !== 'app') appSessions.delete(k);
    if (ENDS_UNSAVED.has(source)) unsavedSessions.delete(k);
    await enforceCap();
    changed(path);
    return entry;
  }

  /** A delete the app could not read first (an external one): the last on-disk version, marked deleted. Queue only. */
  async function mark(path: WsPath, source: 'delete') {
    touched.add(key(path));
    const log = await findLog(path);
    const last = newestOnDisk(log);
    if (!log || !last) return;
    const entry: HistoryEntry = { time: now(), hash: last.hash, source, size: last.size };
    addRefs([entry]);
    log.entries.push(entry);
    await appendLog(log.name, entryLine(entry));
    appSessions.delete(key(path));
    unsavedSessions.delete(key(path));
    changed(path);
  }

  /** Decoded text of a workspace file, or null for folders, binaries, large or missing files. */
  async function readWorkspaceText(absolute: string): Promise<string | null> {
    try {
      const s = await lstat(absolute);
      if (!s.isFile() || s.size > options.textSizeLimitBytes) return null;
      // Word and RTF documents are kept in history as the Markdown the editor shows.
      const format = richDocFormat(absolute);
      if (format) return (await loadRichDocs()).richDocToMarkdown(format, new Uint8Array(await readFile(absolute)));
      const decoded = decode(await readFile(absolute));
      return decoded.kind === 'text' ? decoded.text : null;
    } catch {
      return null;
    }
  }

  async function resolveOrNull(path: WsPath): Promise<string | null> {
    try {
      return await options.access.resolve(path);
    } catch {
      return null;
    }
  }

  /** Every file under a folder (or the file itself), skipping ignored names, write temps, and symlinks. */
  async function filesUnder(path: WsPath, absolute: string): Promise<{ path: WsPath; absolute: string }[]> {
    const s = await lstat(absolute).catch(() => null);
    if (!s) return [];
    if (s.isFile()) return [{ path, absolute }];
    if (!s.isDirectory()) return [];
    const out: { path: WsPath; absolute: string }[] = [];
    const stack = [{ path, absolute }];
    while (stack.length) {
      const dir = stack.pop()!;
      let items: Dirent[];
      try {
        items = await readdir(dir.absolute, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of items) {
        if (item.isSymbolicLink() || isWriteTemp(item.name)) continue;
        const child = { path: wsJoin(dir.path, item.name.normalize('NFC')), absolute: join(dir.absolute, item.name) };
        if (options.ignored(child.path)) continue;
        if (item.isDirectory()) stack.push(child);
        else if (item.isFile()) out.push(child);
      }
    }
    return out;
  }

  const logsWithin = (path: WsPath) => [...logs.values()].filter((l) => wsIsWithin(l.path, path, options.caseInsensitive));

  async function moveLogs(from: WsPath, to: WsPath, folder: boolean) {
    const moving = folder ? logsWithin(from) : [await findLog(from)].filter((l): l is Log => !!l);
    for (const log of moving) {
      const oldPath = log.path;
      const newPath = (to + log.path.slice(from.length)) as WsPath;
      const newName = logName(newPath);
      if (newName === log.name) {
        log.path = newPath;
        await appendLog(log.name, pathLine(newPath));
      } else {
        const existing = await findLog(newPath);
        logs.delete(log.name);
        if (existing) {
          // A file with history (a deleted one, say) lived at the target before: keep both, in time order.
          existing.entries = [...existing.entries, ...log.entries].sort((a, b) => a.time - b.time);
          existing.path = newPath;
          await rewriteLog(existing);
          await removeLogFile(log.name);
        } else {
          await renameLogFile(log.name, newName);
          log.name = newName;
          log.path = newPath;
          logs.set(newName, log);
          await appendLog(newName, pathLine(newPath));
        }
      }
      for (const sessions of [appSessions, unsavedSessions]) {
        const s = sessions.get(key(oldPath));
        sessions.delete(key(oldPath));
        if (s) sessions.set(key(newPath), s);
      }
      touched.add(key(oldPath));
      touched.add(key(newPath));
      changed(oldPath);
      changed(newPath);
    }
  }

  /** Runs a hook body without ever failing the write it guards: history is the safety net, not a gate. */
  const safely = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      console.error(`history: ${what} failed`, error);
    }
  };

  const hooks: MutationHooks = {
    beforeOverwrite: (path) =>
      safely('beforeOverwrite', () =>
        serial(async () => {
          const absolute = await resolveOrNull(path);
          const text = absolute && (await readWorkspaceText(absolute));
          if (text === null) return;
          const log = await findLog(path);
          if (newestOnDisk(log)?.hash === sha256(text)) return;
          await record(path, text, log?.entries.length ? 'external' : 'initial');
        }),
      ),
    afterWrite: (path: WsPath, text: string, source: WriteSource) =>
      safely('afterWrite', () =>
        serial(async () => {
          if (source !== 'rewrite') return record(path, text, source === 'restore' ? 'restore' : 'app');
          // A link rewrite is its own version: the typing before it stays, and typing after it starts anew.
          appSessions.delete(key(path));
          await record(path, text, 'app');
          appSessions.delete(key(path));
        }),
      ),
    beforeDelete: (path) =>
      safely('beforeDelete', () =>
        serial(async () => {
          const absolute = await resolveOrNull(path);
          if (!absolute) return;
          for (const file of await filesUnder(path, absolute)) {
            const text = await readWorkspaceText(file.absolute);
            if (text !== null) await record(file.path, text, 'delete');
            else await mark(file.path, 'delete');
          }
        }),
      ),
    afterMove: (from, to) =>
      safely('afterMove', async () => {
        const absolute = await resolveOrNull(to);
        const folder = !!absolute && !!(await lstat(absolute).catch(() => null))?.isDirectory();
        // A folder's logs are found by path, which needs the whole index.
        if (folder) await indexReady;
        await serial(() => moveLogs(from, to, folder));
      }),
  };

  // ---- baseline seeding ---------------------------------------------------

  const consumer: ScanConsumer = {
    name: 'history',
    async onEntry(entry: ScannedEntry) {
      if (entry.kind !== 'file' || entry.text === null) return;
      await indexReady;
      // The scanner hashed the file's bytes; without a BOM those are exactly the text's bytes.
      const hash = entry.hash !== null && Buffer.byteLength(entry.text) === entry.size ? entry.hash : sha256(entry.text);
      if (newestOnDisk(logs.get(logName(entry.path)))?.hash === hash) return;
      pending.set(key(entry.path), { path: entry.path, hash, text: entry.text });
    },
    onComplete() {
      // Outside the scan: the scanner resolves without waiting for the baseline.
      void seed().catch((error: unknown) => console.error('history: seeding failed', error));
    },
  };

  let seeded: () => void;
  const seedDone = new Promise<void>((resolve) => (seeded = resolve));

  /** Low-priority baseline after the scan (VISION Clarification 6, "Baseline on workspace open"). */
  async function seed() {
    try {
      await indexReady;
      const items = [...pending.values()];
      pending.clear();
      for (let i = 0; i < items.length && !closed; i += SEED_CHUNK) {
        const chunk = items.slice(i, i + SEED_CHUNK);
        await serial(async () => {
          for (const item of chunk) {
            if (touched.has(key(item.path))) continue;
            await record(item.path, item.text, 'initial', item.hash);
          }
        });
        await nextTurn();
      }
      if (closed) return;
      await serial(enforceCap);
      await serial(sweepBlobs);
      await serial(writeSnapshot);
    } finally {
      seeded();
    }
  }

  /** Deletes blobs and temp files nothing references, left by a crash between writes. */
  async function sweepBlobs() {
    for (const [dir, keep] of [
      [blobDir, (n: string) => blobs.has(n)],
      [logDir, (n: string) => n.endsWith('.jsonl')],
      [options.dir, (n: string) => !n.endsWith('.tmp')],
    ] as const) {
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (!keep(name)) await rm(join(dir, name), { force: true }).catch(() => {});
      }
    }
  }

  // ---- public -------------------------------------------------------------

  return {
    hooks,
    consumer,
    ready: Promise.all([indexReady, seedDone]).then(() => serial(async () => {})),

    async recordExternal(changes) {
      for (const change of changes) {
        if (closed) return;
        if (change.type === 'delete') {
          const folder = !indexed ? [] : logsWithin(change.path).filter((l) => key(l.path) !== key(change.path));
          await safely('recordExternal', () =>
            serial(async () => {
              await mark(change.path, 'delete');
              for (const log of folder) await mark(log.path, 'delete');
            }),
          );
        } else if (change.stat.kind === 'file') {
          await safely('recordExternal', () =>
            serial(async () => {
              const absolute = await resolveOrNull(change.stat.path);
              const text = absolute && (await readWorkspaceText(absolute));
              if (text !== null) await record(change.stat.path, text, 'external');
            }),
          );
        }
      }
    },

    noteRead(path) {
      unsavedSessions.delete(key(path));
    },

    setMaxBytes: (bytes) =>
      serial(async () => {
        maxBytes = bytes;
        await enforceCap();
      }),

    list: (path) => serial(async () => [...((await findLog(path))?.entries ?? [])].reverse()),

    async readBlob(hash) {
      if (!isHash(hash)) return null;
      try {
        return await readFile(blobFile(hash), 'utf8');
      } catch {
        return null;
      }
    },

    async listDeleted() {
      await indexReady;
      const candidates = await serial(async () =>
        [...logs.values()].flatMap((log) => {
          const newest = log.entries.at(-1);
          return newest?.source === 'delete' ? [{ path: log.path, deletedAt: newest.time, lastHash: newest.hash, size: newest.size }] : [];
        }),
      );
      const out: DeletedFile[] = [];
      for (const c of candidates) {
        const absolute = await resolveOrNull(c.path);
        if (!absolute || !(await lstat(absolute).catch(() => null))) out.push(c);
      }
      return out.sort((a, b) => b.deletedAt - a.deletedAt);
    },

    async recordLocalUnsaved(path, text) {
      return serial(async () => {
        const entry = await record(path, text, 'local-unsaved');
        if (!entry) throw new Error(`Too large for history: ${path}`);
        // A deduplicated blob may have disappeared since the last scan.
        // Verify it while the queue still protects the entry from replacement.
        const file = blobFile(entry.hash);
        if (await readFile(file, 'utf8').catch(() => null) !== text) {
          const tmp = `${file}.${process.pid}.tmp`;
          await writeFile(tmp, encodeText(text));
          await rename(tmp, file);
          if (await readFile(file, 'utf8') !== text) throw new Error(`Could not verify the recovery copy of ${path}`);
        }
        return entry;
      });
    },

    async close() {
      closed = true;
      await serial(writeSnapshot).catch((error: unknown) => console.error('history: snapshot failed', error));
    },
  };
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}
