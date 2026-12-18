import type * as parcel from '@parcel/watcher';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import type { WsPath } from '../../contracts/paths';
import type { ExpectedSelfChange, FileChange, Watcher, WatcherState } from '../../contracts/watcher';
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
  /** A subscription or event batch failed and changes may have been missed. */
  onError?(error: unknown): void;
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
    }).catch((error: unknown) => {
      // A failed stat or listener must not poison later batches or reject close().
      // The supervisor will resubscribe and reconcile the missed changes.
      options.onError?.(error);
    });
  };

  const subscription = await (options.subscribe ?? loadParcelSubscribe())(
    root,
    (error, events) => {
      // After the native callback returns: the supervisor unsubscribes in response.
      if (error) queueMicrotask(() => options.onError?.(error));
      else handle(events);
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

export interface SupervisorOptions {
  /** Waits for this before the first subscription (the first listing). */
  after: Promise<unknown>;
  /** One subscription; later trouble arrives through `onError`. */
  start(onError: (error: unknown) => void): Promise<WatcherHandle>;
  /** A subscription went live. `restarted`: one failed before it, so changes in between may be missing. */
  onLive(handle: WatcherHandle, restarted: boolean): void;
  onState(state: WatcherState): void;
  onError(error: unknown): void;
  /** Automatic resubscribes before `failed`; each waits `restartBackoffMs`, doubling. */
  restartLimit: number;
  restartBackoffMs: number;
  /** A subscription that stays live this long earns back the whole allowance. */
  stableResetMs: number;
  now?(): number;
}

export type SupervisedWatcher = ReturnType<typeof superviseWatcher>;

/**
 * Keeps one subscription alive: an error closes it and subscribes again after a
 * backoff, a bounded number of times, then waits for retry(). No polling: only
 * subscription and batch errors start a restart.
 */
export function superviseWatcher(options: SupervisorOptions) {
  const now = options.now ?? Date.now;
  let state: WatcherState = 'starting';
  let handle: WatcherHandle | null = null;
  let failures = 0;
  let liveSince = 0;
  let generation = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** In-flight start() calls and old-handle closes that close() must drain before exiting. */
  const pending = new Set<Promise<unknown>>();
  const track = (work: Promise<unknown>) => {
    const done = work.then(() => {}, () => {});
    pending.add(done);
    void done.finally(() => pending.delete(done));
  };

  const setState = (next: WatcherState) => {
    if (next === state) return;
    state = next;
    options.onState(next);
  };

  const connect = async (restarted: boolean) => {
    const mine = ++generation;
    let next: WatcherHandle;
    try {
      next = await options.start((error) => {
        if (mine === generation) fail(error);
      });
    } catch (error) {
      if (mine === generation) fail(error);
      return;
    }
    if (closed || mine !== generation) {
      await next.close().catch(() => {});
      return;
    }
    handle = next;
    liveSince = now();
    setState('live');
    options.onLive(next, restarted);
  };

  const fail = (error: unknown) => {
    if (closed) return;
    options.onError(error);
    generation++; // Later reports from the old subscription are ignored.
    const old = handle;
    handle = null;
    if (old) track(old.close());
    if (liveSince && now() - liveSince >= options.stableResetMs) failures = 0;
    liveSince = 0;
    if (failures >= options.restartLimit) {
      setState('failed');
      return;
    }
    failures++;
    setState('restarting');
    timer = setTimeout(() => track(connect(true)), options.restartBackoffMs * 2 ** (failures - 1));
  };

  void options.after.then(() => {
    if (!closed) track(connect(false));
  }).catch(fail);

  return {
    state: (): WatcherState => state,
    retry(): void {
      if (closed || state !== 'failed') return;
      failures = 0;
      setState('restarting');
      track(connect(true));
    },
    async close(): Promise<void> {
      closed = true;
      clearTimeout(timer);
      generation++;
      const last = handle;
      handle = null;
      const err = last ? last.close().then(() => null, (e: unknown) => e) : Promise.resolve(null);
      const failure = await err;
      while (pending.size > 0) await Promise.all([...pending]);
      if (failure !== null) throw failure;
    },
  };
}
