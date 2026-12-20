import type { editor } from 'monaco-editor/editor/editor.api';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { wsIsWithin } from '../../shared/workspace-path';

interface Entry {
  path: WsPath;
  text: string;
  bytes: number;
  value: unknown;
  dispose?(): void;
}

interface Place { anchor: number; head: number; scrollTop: number }

interface Active {
  path: WsPath;
  bytes: number;
  stale: boolean;
  trim(limit: number): number;
}

/** A workspace owns both mounted stacks and snapshots. A split model registers once. */
export class EditorHistory {
  private entries = new Map<string, Entry>();
  private active = new Set<Active>();
  private used = 0;
  private maximum = behavior('editorHistoryMaxBytes');
  private scheduled = false;
  readonly markdownPlaces = new Map<string, Place>();
  readonly richPlaces = new Map<string, Place>();
  readonly codePlaces = new Map<string, editor.ICodeEditorViewState>();

  retainTabs(ids: Set<string>) {
    for (const places of [this.markdownPlaces, this.richPlaces, this.codePlaces]) {
      for (const id of places.keys()) if (!ids.has(id)) places.delete(id);
    }
  }

  get limit() { return this.maximum; }

  resize(bytes: number) {
    this.maximum = bytes;
    this.enforce();
  }

  private enforce() {
    // Closed views are eligible first. Mounted editors keep the newest steps that fit.
    while (this.used > this.maximum && this.entries.size) this.remove(this.entries.keys().next().value!)?.dispose?.();
    if (this.used <= this.maximum) return;
    for (const item of [...this.active]) {
      if (this.used <= this.maximum) break;
      if (!item.bytes || !this.active.has(item)) continue;
      const remaining = item.trim(Math.max(0, item.bytes - (this.used - this.maximum)));
      this.used += remaining - item.bytes;
      item.bytes = remaining;
    }
  }

  track(path: WsPath, trim: Active['trim']) {
    const item: Active = { path, bytes: 0, stale: false, trim };
    this.active.add(item);
    return {
      update: (bytes: number) => {
        if (!this.active.delete(item)) return;
        this.active.add(item);
        this.used += bytes - item.bytes;
        item.bytes = bytes;
        // Editors cannot be reconfigured from inside their own change listeners.
        if (this.used <= this.maximum || this.scheduled) return;
        this.scheduled = true;
        queueMicrotask(() => {
          this.scheduled = false;
          this.enforce();
        });
      },
      release: () => {
        if (!this.active.delete(item)) return false;
        this.used -= item.bytes;
        return !item.stale;
      },
    };
  }

  /** A moved/deleted view may unmount after the watcher or tree callback. */
  invalidate(path: WsPath, insensitive: boolean, removed = false) {
    for (const [key, entry] of this.entries) {
      if (wsIsWithin(entry.path, path, insensitive)) this.remove(key)?.dispose?.();
    }
    if (removed) for (const item of this.active) {
      if (wsIsWithin(item.path, path, insensitive)) item.stale = true;
    }
  }

  clear() {
    this.retainTabs(new Set());
    this.active.clear();
    this.maximum = 0;
    for (const entry of this.entries.values()) entry.dispose?.();
    this.entries.clear();
    this.used = 0;
  }

  remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) {
      this.used -= entry.bytes;
      this.entries.delete(key);
    }
    return entry;
  }

  put(key: string, entry: Entry) {
    this.remove(key)?.dispose?.();
    if (entry.bytes > this.maximum) {
      entry.dispose?.();
      return;
    }
    this.entries.set(key, entry);
    this.used += entry.bytes;
    this.resize(this.maximum);
  }
}

export type ActiveHistory = ReturnType<EditorHistory['track']>;

const caches = new WeakMap<BufferStore, EditorHistory>();
export function editorHistory(buffers: BufferStore): EditorHistory {
  const existing = caches.get(buffers);
  if (existing) return existing;
  const cache = new EditorHistory();
  caches.set(buffers, cache);
  const clear = () => cache.clear();
  if (buffers.lifetime.aborted) clear();
  else buffers.lifetime.addEventListener('abort', clear, { once: true });
  return cache;
}

/** Each editor type owns its snapshot format. Paths share the same eviction order. */
export function historySlot<T>(kind: string, dispose?: (value: T) => void) {
  return {
    take(buffers: BufferStore, path: WsPath, text: string): T | undefined {
      const entry = editorHistory(buffers).remove(kind + ':' + path);
      if (entry?.text === text) return entry.value as T;
      entry?.dispose?.();
      return undefined;
    },
    save(buffers: BufferStore, path: WsPath, text: string, value: T, payloadBytes: number) {
      const bytes = 512 + 2 * (text.length + path.length) + payloadBytes;
      editorHistory(buffers).put(kind + ':' + path, { path, text, bytes, value, dispose: dispose ? () => dispose(value) : undefined });
    },
  };
}
