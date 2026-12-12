import type * as parcel from '@parcel/watcher';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import type { WsPath } from '../../contracts/paths';
import type { ExpectedSelfChange, FileChange, Watcher } from '../../contracts/watcher';
import { createIgnoreMatcher, isWriteTemp, toWatcherGlobs } from '../../shared/ignore';
import { wsPathFromAbsolute, wsPathKey } from '../../shared/workspace-path';
import { statOrNull, toFileStat } from '../fs-stat';

let cachedSubscribe: typeof parcel.subscribe | null = null;

/**
 * Loads `@parcel/watcher` lazily. On macOS, `node-pty` must load first: both
 * addons export weak `Napi::details::CallbackData::Wrapper` symbols, and
 * `@parcel/watcher` is compiled without C++ exceptions while `node-pty` throws
 * `Napi::Error`. Because macOS dyld coalesces weak symbols in load order, loading
 * `watcher.node` first causes any C++ throw in `pty.node` (e.g. `PtyResize` EBADF)
 * to hit `std::terminate()` / `SIGABRT` instead of unwinding to JavaScript.
 */
function loadParcelSubscribe(): typeof parcel.subscribe {
  if (cachedSubscribe) return cachedSubscribe;
  const load = createRequire(typeof __filename === 'string' ? __filename : join(process.cwd(), 'package.json'));
  if (process.platform === 'darwin') {
    try {
      load('node-pty');
    } catch {
      // Optional preload; terminal-host surfaces any real load failure on first start.
    }
  }
  cachedSubscribe = (load('@parcel/watcher') as typeof parcel).subscribe;
  return cachedSubscribe;
}

/**
 * Block: watcher (main). One recursive `@parcel/watcher` subscription per
 * workspace (VISION Clarification 4). Event-driven only: no timers, no polling.
 */
export interface WatcherHandle extends Watcher {
  close(): Promise<void>;
}

export interface WatcherOptions {
  /** Shared with the write path before the native subscription is ready. */
  selfChanges?: ReturnType<typeof createSelfChanges>;
  /** Real path of the workspace root. */
  root: string;
  caseInsensitive: boolean;
  ignoreGlobs: readonly string[];
  subscribe?: typeof parcel.subscribe;
}

/**
 * The platform's native backend, named explicitly. With 'default', @parcel/watcher
 * first tries to reach watchman by spawning it synchronously; on Windows inside
 * Electron that froze the main process for about 5 s when watchman is not installed.
 */
export function nativeBackend(platform: NodeJS.Platform = process.platform): parcel.BackendType {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'fs-events';
  return 'inotify';
}

export function createSelfChanges(caseInsensitive: boolean) {
  const expectations = new Map<string, ExpectedSelfChange>();

  const isSelf = (change: FileChange): boolean => {
    const path = change.type === 'delete' ? change.path : change.stat.path;
    const key = wsPathKey(path, caseInsensitive);
    const exp = expectations.get(key);
    if (!exp) return false;
    if (exp.type === 'absent') {
      if (change.type === 'delete') return true;
      expectations.delete(key); // Recreated by someone else.
      return false;
    }
    if (change.type !== 'delete' && change.stat.mtimeMs === exp.mtimeMs && change.stat.size === exp.size) return true;
    expectations.delete(key);
    return false;
  };
  return {
    isSelf,
    expectSelfChange(change: ExpectedSelfChange) { expectations.set(wsPathKey(change.path, caseInsensitive), change); },
  };
}

export async function createWatcher(options: WatcherOptions): Promise<WatcherHandle> {
  const { root, caseInsensitive } = options;
  const ignored = createIgnoreMatcher(options.ignoreGlobs);
  const listeners = new Set<(changes: FileChange[]) => void>();
  const { isSelf, expectSelfChange } = options.selfChanges ?? createSelfChanges(caseInsensitive);
  let chain = Promise.resolve();

  const toChange = async (event: parcel.Event): Promise<FileChange | null> => {
    const path = wsPathFromAbsolute(root, event.path, caseInsensitive);
    if (path === null || path === '' || ignored(path) || isWriteTemp(basename(event.path))) return null;
    if (event.type === 'delete') return { type: 'delete', path };
    const s = await statOrNull(event.path);
    if (!s) return { type: 'delete', path };
    return { type: event.type, stat: toFileStat(path, s) };
  };

  const handle = (events: parcel.Event[]) => {
    chain = chain.then(async () => {
      const changes = await Promise.all(events.map(toChange));
      const latest = new Map<string, FileChange>();
      for (const change of changes) {
        if (!change) continue;
        const path: WsPath = change.type === 'delete' ? change.path : change.stat.path;
        const key = wsPathKey(path, caseInsensitive);
        // Windows reports a new file as create + update in one batch; it is still new.
        const earlier = latest.get(key);
        latest.set(key, earlier?.type === 'create' && change.type === 'update' ? { type: 'create', stat: change.stat } : change);
      }
      const external = [...latest.values()].filter((c) => !isSelf(c));
      if (external.length) for (const listener of listeners) listener(external);
    });
  };

  const subscription = await (options.subscribe ?? loadParcelSubscribe())(
    root,
    (error, events) => {
      if (!error) handle(events);
    },
    { ignore: toWatcherGlobs(options.ignoreGlobs), backend: nativeBackend() },
  );

  return {
    onExternalChanges(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    expectSelfChange,
    async close() {
      listeners.clear();
      await subscription.unsubscribe();
      await chain;
    },
  };
}
