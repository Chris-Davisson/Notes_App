import type { BufferEvent, BufferStore, ConflictChoice, EditOrigin, FileBuffer, PendingEdits } from '../../contracts/buffer-store';
import type { NotesApi } from '../../contracts/ipc';
import type { FileStat, WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { wsPathKey } from '../../shared/workspace-path';

/**
 * Block: buffer-store (renderer). One FileBuffer per open path (VISION
 * Clarifications 1, 3, 4). Two rules: a buffer turns dirty only from a user edit,
 * and a write never lands over a disk change the buffer has not seen.
 */
export interface BufferStoreOptions {
  api: Pick<NotesApi, 'invoke' | 'on'>;
  autosaveDebounceMs: number;
  caseInsensitive: boolean;
  /** Initial save mode (`true` by default; `false` disables debounced autosave timers until `save` or `flushAll`). */
  autoSave?: boolean;
  /**
   * Runs the moment a conflict is detected, before it is reported or anything
   * else happens: app-shell records the unsaved text as `local-unsaved` here
   * (VISION Clarification 4, "Conflict-bar fatigue"). Runs on every detection.
   */
  beforeConflict?: (buffer: Readonly<FileBuffer>) => Promise<void>;
  /** Runs before Accept Disk or Revert replaces unsaved text; app-shell records it the same way. */
  beforeDiscard?: (buffer: Readonly<FileBuffer>) => Promise<void>;
}

interface Entry {
  buffer: FileBuffer;
  timer: ReturnType<typeof setTimeout> | null;
  saving: Promise<void> | null;
  /** An external change that arrived mid-save; handled once the save settles. */
  deferred: FileChange | null;
}

export type BufferStoreHandle = BufferStore & {
  /** Starts listening for watcher changes; returns the stop function. Effects own the subscription. */
  connect(): () => void;
  /**
   * Re-checks the disk for a path an app operation changed (restore, undo). The
   * watcher suppresses the app's own writes, so no buffer hears about them
   * otherwise. Behaves like an external change: clean reloads, dirty conflicts.
   */
  refresh(path: WsPath): Promise<void>;
  /** Snapshots any dirty buffers via `beforeDiscard` without writing to disk (used on quit in Manual Save mode). */
  stashUnsaved(): Promise<void>;
};

export function createBufferStore(options: BufferStoreOptions): BufferStoreHandle {
  const { api } = options;
  let autoSaveEnabled = options.autoSave !== false;
  const entries = new Map<string, Entry>();
  const opening = new Map<string, Promise<FileBuffer>>();
  const listeners = new Map<string, Set<(event: BufferEvent) => void>>();
  /** Open holds per path (Phase 3 decision 2). */
  const holds = new Map<string, number>();
  /** Editors' pending-edit flushers per path (`addFlusher`). */
  const flushers = new Map<string, Set<PendingEdits>>();
  const hasPending = (path: WsPath) => [...(flushers.get(key(path)) ?? [])].some((f) => f.pending());
  async function runFlushers(path: WsPath) {
    for (const f of [...(flushers.get(key(path)) ?? [])]) {
      try {
        await f.flush();
      } catch (error) {
        console.error(`flushing pending edits failed for ${path}`, error);
      }
    }
  }
  const key = (path: WsPath) => wsPathKey(path, options.caseInsensitive);

  const snapshot = (b: FileBuffer): FileBuffer => ({ ...b });
  const emit = (path: WsPath, event: BufferEvent) => {
    for (const k of [key(path), '*']) for (const l of listeners.get(k) ?? []) l(event);
  };
  const changed = (e: Entry) => emit(e.buffer.path, { type: 'changed', buffer: snapshot(e.buffer) });

  const clearTimer = (e: Entry) => {
    if (e.timer !== null) clearTimeout(e.timer);
    e.timer = null;
  };

  const schedule = (e: Entry) => {
    clearTimer(e);
    if (e.buffer.state === 'conflict' || e.buffer.state === 'readOnly') return;
    e.timer = setTimeout(() => void save(e), options.autosaveDebounceMs);
  };

  /** A failed snapshot must not hold the conflict back: the bar is the user's only way out. */
  async function snapshotUnsaved(run: ((b: Readonly<FileBuffer>) => Promise<void>) | undefined, b: FileBuffer) {
    try {
      await run?.(snapshot(b));
    } catch (error) {
      console.error(`recording unsaved text failed for ${b.path}`, error);
    }
  }

  async function conflict(e: Entry, disk: FileStat | null) {
    clearTimer(e);
    e.buffer.state = 'conflict';
    await snapshotUnsaved(options.beforeConflict, e.buffer);
    emit(e.buffer.path, { type: 'conflict', path: e.buffer.path, disk });
    changed(e);
  }

  function save(e: Entry): Promise<void> {
    clearTimer(e);
    if (e.saving) return e.saving.then(() => (e.buffer.state === 'dirty' ? save(e) : undefined));
    const b = e.buffer;
    if (b.state !== 'dirty') return Promise.resolve();
    const text = b.text;
    b.state = 'saving';
    changed(e);
    e.saving = (async () => {
      const result = await api.invoke('fs:writeText', { path: b.path, text, bom: b.bom, expectedMtimeMs: b.diskMtimeMs });
      e.saving = null;
      if (result.ok) {
        b.diskText = text;
        b.diskMtimeMs = result.stat.mtimeMs;
        b.state = b.text === text ? 'clean' : 'dirty';
        changed(e);
        if (b.state === 'dirty' && autoSaveEnabled) schedule(e);
      } else if (result.reason === 'conflict') {
        await conflict(e, result.disk);
      } else {
        // Leave it dirty; the next edit retries.
        b.state = 'dirty';
        changed(e);
        console.error(`autosave failed for ${b.path}: ${result.reason}`);
      }
      const later = e.deferred;
      e.deferred = null;
      if (later) await external(e, later);
    })();
    return e.saving;
  }

  async function reload(e: Entry): Promise<void> {
    const b = e.buffer;
    const result = await api.invoke('fs:readText', b.path);
    if (!result.ok) {
      if (result.reason === 'notFound') await conflict(e, null);
      return;
    }
    const old = b.text;
    Object.assign(b, { text: result.content.text, diskText: result.content.text, diskMtimeMs: result.content.mtimeMs, bom: result.content.bom, eol: result.content.eol });
    if (b.state !== 'readOnly') b.state = 'clean';
    if (old !== b.text) emit(b.path, { type: 'reloaded', path: b.path, oldContent: old, newContent: b.text });
    changed(e);
  }

  async function external(e: Entry, change: FileChange): Promise<void> {
    if (e.saving) {
      e.deferred = change;
      return;
    }
    const b = e.buffer;
    if (change.type === 'delete') return conflict(e, null);
    if (change.stat.mtimeMs === b.diskMtimeMs) return;
    if (b.state === 'clean' && hasPending(b.path)) {
      // An editor still holds typing for this buffer: push it in, so the change below meets a dirty buffer and conflicts.
      await runFlushers(b.path);
      if (e.saving) {
        e.deferred = change;
        return;
      }
    }
    if (b.state === 'clean' || b.state === 'readOnly') return reload(e);
    return conflict(e, change.stat);
  }

  const onExternal = (changes: FileChange[]) => {
    for (const change of changes) {
      const path = change.type === 'delete' ? change.path : change.stat.path;
      const prefix = `${key(path)}/`;
      for (const [k, e] of entries) if (k === key(path) || (change.type === 'delete' && k.startsWith(prefix))) void external(e, change);
    }
  };

  async function read(path: WsPath): Promise<FileBuffer> {
    const result = await api.invoke('fs:readText', path);
    if (result.ok) {
      const c = result.content;
      return {
        path,
        text: c.text,
        diskText: c.text,
        diskMtimeMs: c.mtimeMs,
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

  const store: BufferStoreHandle = {
    async open(path) {
      const k = key(path);
      const existing = entries.get(k);
      if (existing) return snapshot(existing.buffer);
      let pending = opening.get(k);
      if (!pending) {
        pending = read(path).then((buffer) => {
          entries.set(k, { buffer, timer: null, saving: null, deferred: null });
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
      holds.set(k, (holds.get(k) ?? 0) + 1);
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
      if (origin !== 'user') return;
      if (e.buffer.state === 'dirty' && text === e.buffer.diskText) {
        clearTimer(e);
        e.buffer.state = 'clean';
        changed(e);
        return;
      }
      if (e.buffer.state === 'clean') e.buffer.state = 'dirty';
      changed(e);
      if (autoSaveEnabled) schedule(e);
    },

    async save(path) {
      await runFlushers(path);
      const e = entries.get(key(path));
      if (!e) return;
      await save(e);
    },

    async revert(path) {
      await runFlushers(path);
      const e = entries.get(key(path));
      if (!e) return;
      clearTimer(e);
      const b = e.buffer;
      if (b.text !== b.diskText) await snapshotUnsaved(options.beforeDiscard, b);
      const old = b.text;
      b.text = b.diskText;
      if (b.state !== 'readOnly') b.state = 'clean';
      if (old !== b.text) emit(b.path, { type: 'reloaded', path: b.path, oldContent: old, newContent: b.text });
      changed(e);
    },

    isAutoSave() {
      return autoSaveEnabled;
    },

    setAutoSave(enabled) {
      if (autoSaveEnabled === enabled) return;
      autoSaveEnabled = enabled;
      for (const e of entries.values()) {
        if (enabled) {
          if (e.buffer.state === 'dirty') schedule(e);
        } else {
          clearTimer(e);
        }
      }
    },

    async flushAll() {
      await Promise.all([...entries.values()].map(async (e) => {
        await runFlushers(e.buffer.path);
        await save(e);
      }));
    },

    async stashUnsaved() {
      await Promise.all([...entries.values()].map(async (e) => {
        await runFlushers(e.buffer.path);
        clearTimer(e);
        if (e.buffer.state === 'dirty' && e.buffer.text !== e.buffer.diskText) {
          await snapshotUnsaved(options.beforeDiscard, e.buffer);
        }
      }));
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
      if (!e || e.buffer.state !== 'conflict') return;
      const b = e.buffer;
      if (choice === 'acceptDisk' && b.text !== b.diskText) await snapshotUnsaved(options.beforeDiscard, b);
      const disk = await api.invoke('fs:readText', path);
      if (choice === 'acceptDisk') {
        if (!disk.ok) return store.close(path);
        b.state = 'clean';
        return reload(e);
      }
      b.diskMtimeMs = disk.ok ? disk.content.mtimeMs : 0;
      b.state = 'dirty';
      const result = await api.invoke('fs:writeText', { path, text: b.text, bom: b.bom, expectedMtimeMs: disk.ok ? disk.content.mtimeMs : null });
      if (result.ok) {
        b.diskText = b.text;
        b.diskMtimeMs = result.stat.mtimeMs;
        b.state = 'clean';
        changed(e);
      } else if (result.reason === 'conflict') {
        await conflict(e, result.disk);
      } else {
        changed(e);
      }
    },

    async close(path) {
      if (!entries.has(key(path))) return;
      await runFlushers(path);
      const e = entries.get(key(path));
      if (!e) return;
      if (autoSaveEnabled) {
        await save(e);
      } else {
        clearTimer(e);
        if (e.buffer.state === 'dirty' && e.buffer.text !== e.buffer.diskText) {
          await snapshotUnsaved(options.beforeDiscard, e.buffer);
        }
      }
      entries.delete(key(path));
      emit(path, { type: 'closed', path });
    },

    subscribe(path, listener) {
      const k = path === '*' ? '*' : key(path);
      let set = listeners.get(k);
      if (!set) listeners.set(k, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },

    connect() {
      return api.on('watcher:externalChanges', onExternal);
    },

    unsavedPaths() {
      return [...entries.values()].filter((e) => e.buffer.state === 'dirty' || e.buffer.state === 'saving' || e.buffer.state === 'conflict').map((e) => e.buffer.path);
    },

    async refresh(path) {
      const e = entries.get(key(path));
      if (!e) return;
      const result = await api.invoke('fs:readText', path);
      if (!result.ok) {
        if (result.reason === 'notFound') await external(e, { type: 'delete', path });
        return;
      }
      const c = result.content;
      await external(e, { type: 'update', stat: { path, kind: 'file', size: c.size, mtimeMs: c.mtimeMs } });
    },
  };
  return store;
}
