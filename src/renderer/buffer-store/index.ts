import type { BufferEvent, BufferStore, ConflictChoice, EditOrigin, FileBuffer, PendingEdits } from '../../contracts/buffer-store';
import type { NotesApi } from '../../contracts/ipc';
import type { FileStat, TextFileContent, WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { editorHistory } from './editor-history';
import { wsPathKey } from '../../shared/workspace-path';

/** Block: buffer-store (renderer). One FileBuffer per open path (VISION Clarifications 1, 3, 4). */
export interface BufferStoreOptions {
  api: Pick<NotesApi, 'invoke' | 'on'>;
  /** The workspace session that owns these buffers. Main rejects late requests from an old session. */
  sessionId: string;
  autosaveDebounceMs: number;
  caseInsensitive: boolean;
  /** Initial save mode (`true` by default; `false` disables debounced autosave timers until `save` or `flushAll`). */
  autoSave?: boolean;
  /** Records local-unsaved text before every conflict event, even when the bar is collapsed. */
  beforeConflict?: (buffer: Readonly<FileBuffer>) => Promise<void>;
  /** Backs up the current text before discard, on manual close or if a write fails on exit. */
  beforeDiscard?: (buffer: Readonly<FileBuffer>) => Promise<void>;
}

interface Entry {
  buffer: FileBuffer;
  timer: ReturnType<typeof setTimeout> | null;
  /** Disk operations run in order for each path. Typing and taking a new hold always happen immediately. */
  queue: Promise<void>;
  revision: number;
  /** Revision whose text was successfully recorded as local-unsaved. */
  backedUp?: number;
}

export type BufferStoreHandle = BufferStore & {
  /** Starts listening for watcher changes; returns the stop function. Effects own the subscription. */
  connect(): () => void;
  /** Re-checks a path changed by an app operation whose watcher event was suppressed. */
  refresh(path: WsPath): Promise<void>;
  /** Snapshots drafts without writing to disk. */
  stashUnsaved(): Promise<void>;
  /** Save or back up all drafts before quitting, reloading, or switching folders. */
  prepareToLeave(): Promise<boolean>;
  /** Once a switch succeeds, prevent late callbacks and unmounts from accessing another workspace. */
  retire(): void;
};

export function createBufferStore(options: BufferStoreOptions): BufferStoreHandle {
  const { api, sessionId } = options;
  let autoSaveEnabled = options.autoSave !== false;
  let retired = false;
  const lifetime = new AbortController();
  const entries = new Map<string, Entry>();
  const opening = new Map<string, Promise<FileBuffer>>();
  const listeners = new Map<string, Set<(event: BufferEvent) => void>>();
  const holds = new Map<string, number>();
  const flushers = new Map<string, Set<PendingEdits>>();
  const key = (path: WsPath) => wsPathKey(path, options.caseInsensitive);
  const current = (e: Entry) => entries.get(key(e.buffer.path)) === e;
  const editors = (e: Entry) => [...(flushers.get(key(e.buffer.path)) ?? [])];
  const hasPending = (e: Entry) => editors(e).some((f) => f.pending());
  const hasUnstored = (e: Entry) => editors(e).some((f) => f.hasUnstoredEdits?.() ?? f.pending());
  const readText = (path: WsPath) => api.invoke('fs:readText', path, sessionId);

  const snapshot = (b: FileBuffer): FileBuffer => ({ ...b });
  const emit = (path: WsPath, event: BufferEvent) => {
    for (const k of [key(path), '*']) for (const l of listeners.get(k) ?? []) l(event);
  };
  const changed = (e: Entry) => emit(e.buffer.path, { type: 'changed', buffer: snapshot(e.buffer) });
  function failure(e: Entry, error: unknown) {
    if (!current(e)) return;
    const b = e.buffer;
    if (b.state === 'saving') b.state = 'dirty';
    b.saveError = error instanceof Error ? error.message : String(error);
    changed(e);
  }

  function enqueue(e: Entry, work: () => Promise<void>): Promise<void> {
    e.queue = e.queue.then(async () => {
      if (current(e)) await work();
    }).catch((error: unknown) => failure(e, error));
    return e.queue;
  }

  async function runFlushers(e: Entry): Promise<boolean> {
    let ok = true;
    for (const f of editors(e)) {
      try {
        if (f.pending()) await f.flush();
      } catch (error) {
        failure(e, error);
        ok = false;
      }
    }
    if (!ok || !current(e)) return false;
    // A worker can finish with a failed serialization or more typing still queued.
    if (hasUnstored(e)) {
      failure(e, 'The editor still has unsaved changes. Try saving again.');
      return false;
    }
    if (e.buffer.state === 'clean' && e.buffer.saveError) {
      delete e.buffer.saveError;
      changed(e);
    }
    return true;
  }

  const clearTimer = (e: Entry) => {
    if (e.timer !== null) clearTimeout(e.timer);
    e.timer = null;
  };

  const schedule = (e: Entry) => {
    clearTimer(e);
    if (!autoSaveEnabled || e.buffer.state !== 'dirty') return;
    e.timer = setTimeout(() => {
      e.timer = null;
      void enqueue(e, async () => {
        if (autoSaveEnabled) await save(e);
      });
    }, options.autosaveDebounceMs);
  };

  async function backUp(e: Entry, run: BufferStoreOptions['beforeDiscard']): Promise<boolean> {
    if (!current(e)) return false;
    const revision = e.revision;
    try {
      if (!run) throw new Error('File History is unavailable.');
      await run(snapshot(e.buffer));
      e.backedUp = revision;
      return current(e) && revision === e.revision;
    } catch (error) {
      console.error(`recording unsaved text failed for ${e.buffer.path}`, error);
      failure(e, error);
      return false;
    }
  }

  async function conflict(e: Entry, disk: FileStat | null) {
    clearTimer(e);
    e.buffer.state = 'conflict';
    // A failed backup must still surface the conflict and allow a retry.
    if (options.beforeConflict) await backUp(e, options.beforeConflict);
    if (!current(e)) return;
    emit(e.buffer.path, { type: 'conflict', path: e.buffer.path, disk });
    changed(e);
  }

  /** Both normal saves and Keep Mine acknowledge only the text actually sent. */
  async function save(e: Entry, expectedMtimeMs?: number | null, expectedHash?: string): Promise<void> {
    clearTimer(e);
    const b = e.buffer;
    const keepMine = expectedMtimeMs !== undefined;
    if (!current(e) || (keepMine ? b.state !== 'conflict' : b.state !== 'dirty')) return;
    const text = b.text;
    b.state = 'saving';
    changed(e);
    try {
      const hash = keepMine ? expectedHash : b.diskHash;
      const request = { path: b.path, text, bom: b.bom, expectedMtimeMs: keepMine ? expectedMtimeMs : b.diskMtimeMs, ...(hash ? { expectedHash: hash } : {}) };
      const result = await api.invoke('fs:writeText', request, sessionId);
      if (!current(e)) return;
      if (result.ok) {
        b.diskText = text;
        b.diskMtimeMs = result.stat.mtimeMs;
        if (result.contentHash) b.diskHash = result.contentHash;
        else delete b.diskHash;
        b.state = b.text === text ? 'clean' : 'dirty';
        delete b.saveError;
        changed(e);
        if (b.state === 'dirty') schedule(e);
      } else if (result.reason === 'conflict') {
        await conflict(e, result.disk);
      } else {
        b.state = keepMine ? 'conflict' : 'dirty';
        failure(e, result.message || result.reason);
      }
    } catch (error) {
      b.state = keepMine ? 'conflict' : 'dirty';
      failure(e, error);
    }
  }

  function replaceText(e: Entry, c: TextFileContent) {
    const b = e.buffer;
    const old = b.text;
    Object.assign(b, { text: c.text, diskText: c.text, diskMtimeMs: c.mtimeMs, bom: c.bom, eol: c.eol });
    if (c.contentHash) b.diskHash = c.contentHash;
    else delete b.diskHash;
    b.state = c.readOnly ? 'readOnly' : 'clean';
    if (c.readOnly) b.readOnlyReason = c.readOnly;
    else delete b.readOnlyReason;
    delete b.saveError;
    e.revision++;
    if (old !== b.text) emit(b.path, { type: 'reloaded', path: b.path, oldContent: old, newContent: b.text });
    changed(e);
  }

  /** A watcher change or a manual refresh. Never replace typing that arrived while reading. */
  async function external(e: Entry, change?: FileChange): Promise<void> {
    const b = e.buffer;
    if (hasPending(e)) await runFlushers(e);
    if (!current(e)) return;
    if (change?.type === 'delete') return conflict(e, null);
    if (change && change.stat.mtimeMs !== b.diskMtimeMs && (b.state === 'dirty' || b.state === 'conflict' || hasPending(e))) return conflict(e, change.stat);
    const revision = e.revision;
    const result = await readText(b.path);
    if (!current(e)) return;
    if (!result.ok) {
      if (result.reason === 'notFound') await conflict(e, null);
      else failure(e, result.message || result.reason);
      return;
    }
    const c = result.content;
    if (c.mtimeMs === b.diskMtimeMs && c.contentHash === b.diskHash && c.text === b.diskText && c.readOnly === b.readOnlyReason && c.bom === b.bom) return;
    if (hasPending(e)) await runFlushers(e);
    if (!current(e)) return;
    if (revision !== e.revision || hasPending(e) || (b.state !== 'clean' && b.state !== 'readOnly')) {
      return conflict(e, { path: b.path, kind: 'file', size: c.size, mtimeMs: c.mtimeMs });
    }
    replaceText(e, c);
  }

  const onExternal = (changes: FileChange[]) => {
    for (const change of changes) {
      const path = change.type === 'delete' ? change.path : change.stat.path;
      if (change.type === 'delete' || change.stat.kind === 'file') {
        editorHistory(store).invalidate(path, options.caseInsensitive, change.type === 'delete');
      }
      const prefix = `${key(path)}/`;
      for (const [k, e] of entries) {
        if (k === key(path) || (change.type === 'delete' && k.startsWith(prefix))) void enqueue(e, () => external(e, change));
      }
    }
  };

  async function read(path: WsPath): Promise<FileBuffer> {
    const result = await readText(path);
    if (result.ok) {
      const c = result.content;
      return {
        path,
        text: c.text,
        diskText: c.text,
        diskMtimeMs: c.mtimeMs,
        ...(c.contentHash ? { diskHash: c.contentHash } : {}),
        bom: c.bom,
        eol: c.eol,
        state: c.readOnly ? 'readOnly' : 'clean',
        ...(c.readOnly ? { readOnlyReason: c.readOnly } : {}),
      };
    }
    if (result.reason === 'binary') {
      return { path, text: '', diskText: '', diskMtimeMs: 0, bom: false, eol: 'none', state: 'readOnly', readOnlyReason: 'binary' };
    }
    throw new Error(`Cannot open ${path}: ${result.reason}`);
  }

  const safe = (e: Entry) =>
    !hasUnstored(e) && (e.buffer.state === 'clean' || e.buffer.state === 'readOnly' || (e.buffer.state !== 'saving' && e.backedUp === e.revision));

  /** A closed tab may be the only place a draft exists. Check the latest revision after each async step. */
  async function protect(e: Entry, write: boolean): Promise<boolean> {
    if (!(await runFlushers(e))) return false;
    clearTimer(e);
    if (write) await save(e);
    if (!current(e) || hasUnstored(e)) return false;
    if (!safe(e)) {
      if (!(await backUp(e, options.beforeDiscard ?? options.beforeConflict))) return false;
    }
    return safe(e);
  }

  async function prepare(write: boolean): Promise<boolean> {
    const results = await Promise.all([...entries.values()].map(async (e) => {
      let ok = false;
      await enqueue(e, async () => { ok = await protect(e, write); });
      return !current(e) || ok;
    }));
    // Typing in another file may have arrived while a slow file was being saved.
    return !retired && results.every(Boolean) && [...entries.values()].every(safe);
  }

  function forget(e: Entry) {
    clearTimer(e);
    entries.delete(key(e.buffer.path));
    emit(e.buffer.path, { type: 'closed', path: e.buffer.path });
  }

  const store: BufferStoreHandle = {
    lifetime: lifetime.signal,
    async open(path) {
      if (retired) throw new Error('Workspace closed.');
      const k = key(path);
      const existing = entries.get(k);
      if (existing) return snapshot(existing.buffer);
      let pending = opening.get(k);
      if (!pending) {
        pending = read(path).then((buffer) => {
          if (retired) throw new Error('Workspace closed.');
          entries.set(k, { buffer, timer: null, queue: Promise.resolve(), revision: 0 });
          emit(path, { type: 'opened', buffer: snapshot(buffer) });
          return buffer;
        });
        opening.set(k, pending);
        void pending.finally(() => opening.delete(k)).catch(() => {});
      }
      return snapshot(await pending);
    },

    hold(path) {
      const k = key(path);
      if (!retired) holds.set(k, (holds.get(k) ?? 0) + 1);
      return store.open(path);
    },

    async release(path) {
      const k = key(path);
      const left = (holds.get(k) ?? 0) - 1;
      if (left > 0) {
        holds.set(k, left);
        return;
      }
      holds.delete(k);
      await store.close(path);
    },

    get(path) {
      const e = entries.get(key(path));
      return e ? snapshot(e.buffer) : undefined;
    },

    edit(path, text, origin: EditOrigin) {
      const e = entries.get(key(path));
      if (!e || e.buffer.state === 'readOnly' || text === e.buffer.text) return;
      e.buffer.text = text;
      e.revision++;
      if (origin !== 'user') return;
      if (e.buffer.state === 'dirty' && text === e.buffer.diskText) {
        clearTimer(e);
        e.buffer.state = 'clean';
        delete e.buffer.saveError;
        changed(e);
        return;
      }
      if (e.buffer.state === 'clean') e.buffer.state = 'dirty';
      changed(e);
      schedule(e);
    },

    async save(path) {
      const e = entries.get(key(path));
      if (e) await enqueue(e, async () => {
        if (await runFlushers(e)) await save(e);
      });
    },

    async revert(path) {
      const e = entries.get(key(path));
      if (!e) return;
      await enqueue(e, async () => {
        if (!(await runFlushers(e))) return;
        if (e.buffer.state === 'conflict') return resolve(e, 'acceptDisk');
        clearTimer(e);
        const b = e.buffer;
        if (b.state !== 'dirty') return;
        if (options.beforeDiscard && !(await backUp(e, options.beforeDiscard))) return;
        if (hasPending(e)) return;
        const old = b.text;
        b.text = b.diskText;
        b.state = 'clean';
        e.revision++;
        delete b.saveError;
        if (old !== b.text) emit(b.path, { type: 'reloaded', path: b.path, oldContent: old, newContent: b.text });
        changed(e);
      });
    },

    isAutoSave() {
      return autoSaveEnabled;
    },

    setAutoSave(enabled) {
      if (autoSaveEnabled === enabled) return;
      autoSaveEnabled = enabled;
      for (const e of entries.values()) schedule(e);
    },

    async flushAll() {
      await Promise.all([...entries.values()].map((e) => store.save(e.buffer.path)));
    },

    async stashUnsaved() {
      await prepare(false);
    },

    prepareToLeave: () => prepare(autoSaveEnabled),

    retire() {
      retired = true;
      lifetime.abort();
      for (const e of entries.values()) clearTimer(e);
      entries.clear();
      opening.clear();
      holds.clear();
      flushers.clear();
      listeners.clear();
    },

    addFlusher(path, flusher) {
      const k = key(path);
      let set = flushers.get(k);
      if (!set) flushers.set(k, (set = new Set()));
      set.add(flusher);
      return () => {
        set.delete(flusher);
        if (set.size === 0 && flushers.get(k) === set) flushers.delete(k);
      };
    },

    async resolveConflict(path, choice: ConflictChoice) {
      const e = entries.get(key(path));
      if (!e) return;
      await enqueue(e, async () => {
        if (e.buffer.state === 'conflict' && await runFlushers(e)) await resolve(e, choice);
      });
    },

    async close(path) {
      const k = key(path);
      const pending = opening.get(k);
      if (pending) await pending.catch(() => {});
      const e = entries.get(k);
      if (!e) return;
      await enqueue(e, async () => {
        if (holds.has(k) || !(await protect(e, autoSaveEnabled))) return;
        if (holds.has(k) || !current(e) || !safe(e)) return;
        // Keep conflicts and failed writes available to retry when the user reopens the file.
        if (e.buffer.state === 'conflict' || (autoSaveEnabled && e.buffer.state === 'dirty')) return;
        forget(e);
      });
    },

    subscribe(path, listener) {
      const k = path === '*' ? '*' : key(path);
      let set = listeners.get(k);
      if (!set) listeners.set(k, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size && listeners.get(k) === set) listeners.delete(k);
      };
    },

    connect() {
      return api.on('watcher:externalChanges', onExternal);
    },

    unsavedPaths() {
      return [...entries.values()]
        .filter((e) => e.buffer.state === 'dirty' || e.buffer.state === 'saving' || e.buffer.state === 'conflict' || hasPending(e))
        .map((e) => e.buffer.path);
    },

    hasUnsaved(path) {
      const e = entries.get(key(path));
      return !!e && (e.buffer.state === 'dirty' || e.buffer.state === 'saving' || e.buffer.state === 'conflict' || hasPending(e));
    },

    async refresh(path) {
      editorHistory(store).invalidate(path, options.caseInsensitive);
      const e = entries.get(key(path));
      if (e) await enqueue(e, () => external(e));
    },
  };

  async function resolve(e: Entry, choice: ConflictChoice) {
    const b = e.buffer;
    const revision = e.revision;
    if (choice === 'acceptDisk' && b.text !== b.diskText && options.beforeDiscard && !(await backUp(e, options.beforeDiscard))) return;
    const disk = await readText(b.path);
    if (!current(e)) return;
    if (!disk.ok && disk.reason !== 'notFound') {
      failure(e, disk.message || disk.reason);
      return;
    }
    if (choice === 'acceptDisk') {
      if (revision !== e.revision || hasPending(e)) return;
      if (disk.ok) replaceText(e, disk.content);
      else forget(e);
      return;
    }
    await save(e, disk.ok ? disk.content.mtimeMs : null, disk.ok ? disk.content.contentHash : undefined);
  }

  return store;
}
