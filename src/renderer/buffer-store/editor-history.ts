import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';

interface Entry {
  text: string;
  bytes: number;
  value: unknown;
  dispose?(): void;
}

/** Shared by inactive editors. Taking an entry transfers ownership back to the view. */
export class EditorHistory {
  private entries = new Map<string, Entry>();
  private used = 0;
  private maximum = behavior('editorHistoryMaxBytes');

  get limit() { return this.maximum; }

  resize(bytes: number) {
    this.maximum = bytes;
    while (this.used > bytes && this.entries.size) this.remove(this.entries.keys().next().value!)?.dispose?.();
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

const caches = new WeakMap<BufferStore, EditorHistory>();
export function editorHistory(buffers: BufferStore): EditorHistory {
  const existing = caches.get(buffers);
  if (existing) return existing;
  const cache = new EditorHistory();
  caches.set(buffers, cache);
  const clear = () => cache.resize(0);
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
      editorHistory(buffers).put(kind + ':' + path, { text, bytes, value, dispose: dispose ? () => dispose(value) : undefined });
    },
  };
}
