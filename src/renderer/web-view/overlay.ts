import type { BufferEvent, BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { wsDirname, wsIsWithin, wsPathKey } from '../../shared/workspace-path';

/**
 * Pushes unsaved buffer text inside mounted pages' scopes to main, which serves
 * it in place of the file (Phase 5 decision 2). Scopes compare case-folded:
 * pushing a buffer main does not serve is harmless, and main checks scope again.
 */
export interface OverlaySync {
  /** A page is mounted; returns the remover. */
  add(entry: WsPath): () => void;
}

export interface OverlaySyncDeps {
  buffers: BufferStore;
  send(path: WsPath, text: string | null): void;
  /** `webReloadDebounceMs`. */
  debounceMs: number;
}

export function createOverlaySync(deps: OverlaySyncDeps): OverlaySync {
  const scopes = new Map<number, WsPath>();
  let nextId = 0;
  const sent = new Set<string>();
  const timers = new Map<string, { path: WsPath; timer: ReturnType<typeof setTimeout> }>();
  let unsubscribe: (() => void) | null = null;
  const key = (p: WsPath) => wsPathKey(p, true);

  const inScope = (path: WsPath) =>
    [...scopes.values()].some((entry) => {
      const dir = wsDirname(entry);
      return dir === '' ? key(path) === key(entry) : wsIsWithin(path, dir, true);
    });

  const flush = (path: WsPath) => {
    timers.delete(key(path));
    const buffer = deps.buffers.get(path);
    const dirty = buffer !== undefined && inScope(path) && buffer.text !== buffer.diskText;
    if (dirty) {
      sent.add(key(path));
      deps.send(path, buffer.text);
    } else if (sent.delete(key(path))) {
      deps.send(path, null);
    }
  };

  const schedule = (path: WsPath) => {
    const k = key(path);
    const pending = timers.get(k);
    if (pending) clearTimeout(pending.timer);
    timers.set(k, { path, timer: setTimeout(() => flush(path), deps.debounceMs) });
  };

  const onEvent = (event: BufferEvent) => {
    const path = event.type === 'opened' || event.type === 'changed' ? event.buffer.path : event.path;
    if (inScope(path) || sent.has(key(path))) schedule(path);
  };

  return {
    add(entry) {
      const id = nextId++;
      scopes.set(id, entry);
      unsubscribe ??= deps.buffers.subscribe('*', onEvent);
      // Buffers already unsaved when the page mounts.
      for (const path of deps.buffers.unsavedPaths()) if (inScope(path)) schedule(path);
      return () => {
        if (!scopes.delete(id) || scopes.size > 0) return;
        // Main drops every overlay once its last page unmounts.
        unsubscribe?.();
        unsubscribe = null;
        for (const { timer } of timers.values()) clearTimeout(timer);
        timers.clear();
        sent.clear();
      };
    },
  };
}
