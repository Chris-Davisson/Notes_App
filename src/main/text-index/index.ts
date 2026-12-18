import { Worker } from 'node:worker_threads';
import type { WsPath } from '../../contracts/paths';
import type { SearchResult, SearchSnippet } from '../../contracts/text-index';
import type { FileChange } from '../../contracts/watcher';
import type { ScanConsumer } from '../../contracts/workspace-scanner';
import { logDiagnostic } from '../diagnostics';
import type { FromWorker, ToWorker } from './worker-core';

/**
 * Block: text-index (main). The main process's side (Phase 6 decisions 1–4):
 * a scanner consumer and a change feed that pass text and paths to the index
 * in its worker thread, and searches that wait for the worker's answer. Disk
 * is the source; unsaved buffer text is not searched.
 */
export interface TextIndexChannel {
  post(message: ToWorker): void;
  onMessage(listener: (message: FromWorker) => void): void;
  /** The worker stopped on its own (an error or exit); never after close(). */
  onFailure?(listener: (error: unknown) => void): void;
  close(): Promise<void>;
}

export interface TextIndexOptions {
  root: string;
  caseInsensitive: boolean;
  textSizeLimitBytes: number;
  ignoreGlobs: readonly string[];
  /** The worker thread, or a stand-in (tests run the worker core in process). */
  channel: TextIndexChannel;
  /** A fresh worker after a failure; without it, a failed index stays failed until the workspace reopens. */
  restart?(): TextIndexChannel;
  /** Automatic restarts before giving up (until retry()); each waits `restartBackoffMs`, doubling. */
  restartLimit?: number;
  restartBackoffMs?: number;
  /** A worker that stays ready this long earns back its whole restart allowance. */
  stableResetMs?: number;
  now?(): number;
  onReady?(): void;
  /** Search stopped and will not come back on its own: offer retry(). */
  onFailed?(): void;
}

export type TextIndex = ReturnType<typeof createTextIndex>;

/** A worker thread running `scriptPath` (`text-index-worker.cjs`). */
export function workerChannel(scriptPath: string): TextIndexChannel {
  const worker = new Worker(scriptPath);
  worker.unref();
  let stopped = false;
  const failureListeners = new Set<(error: unknown) => void>();
  const fail = (error: unknown) => {
    if (stopped) return;
    stopped = true;
    for (const listener of failureListeners) listener(error);
  };
  worker.on('error', fail);
  worker.on('exit', (code) => fail(new Error(`text-index worker exited with code ${code}`)));
  return {
    post: (message) => {
      if (!stopped) worker.postMessage(message);
    },
    onMessage: (listener) => worker.on('message', listener),
    onFailure: (listener) => failureListeners.add(listener),
    close: async () => {
      stopped = true;
      await worker.terminate();
    },
  };
}

/** The whole workspace, as one folder change: a replacement worker walks it itself. */
const WHOLE_WORKSPACE: FileChange = { type: 'create', stat: { path: '' as WsPath, kind: 'dir', size: 0, mtimeMs: 0 } };

export function createTextIndex(options: TextIndexOptions) {
  const now = options.now ?? Date.now;
  let channel = options.channel;
  let nextId = 0;
  /** Each waiting request with what to answer if the worker dies first. */
  const pending = new Map<number, { resolve: (value: never) => void; empty: unknown }>();
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  let failures = 0;
  let readySince = 0;
  let state: 'running' | 'restarting' | 'failed' | 'closed' = 'running';
  let restartTimer: ReturnType<typeof setTimeout> | undefined;

  const connect = (next: TextIndexChannel, rebuild: boolean) => {
    channel = next;
    state = 'running';
    next.onMessage((message) => {
      if (next !== channel || state !== 'running') return;
      if (message.type === 'ready') {
        readySince = now();
        performance.mark('text-index:ready');
        markReady();
        options.onReady?.();
        return;
      }
      const waiting = pending.get(message.id);
      pending.delete(message.id);
      waiting?.resolve(message.result as never);
    });
    next.onFailure?.((error) => {
      if (next === channel) fail(error);
    });
    next.post({ type: 'init', root: options.root, caseInsensitive: options.caseInsensitive, textSizeLimitBytes: options.textSizeLimitBytes, ignoreGlobs: options.ignoreGlobs });
    if (rebuild) {
      // The scanner fed the first worker; a replacement reads the folder itself.
      next.post({ type: 'changes', changes: [WHOLE_WORKSPACE] });
      next.post({ type: 'ready' });
    }
  };

  const startReplacement = () => {
    const restart = options.restart;
    if (!restart || state === 'closed') return;
    try {
      connect(restart(), true);
    } catch (error) {
      fail(error);
    }
  };

  /** Nothing waits forever on a dead worker; restarts are bounded, then retry() is up to the user. */
  const fail = (error: unknown) => {
    if (state === 'closed') return;
    logDiagnostic('text-index-failed', error);
    const stableMs = options.stableResetMs ?? 0;
    if (stableMs > 0 && readySince && now() - readySince >= stableMs) failures = 0;
    readySince = 0;
    const restart = options.restart;
    const limit = options.restartLimit ?? 0;
    const giveUp = !restart || failures >= limit;
    state = giveUp ? 'failed' : 'restarting';
    settlePending();
    void channel.close().catch(() => {});
    if (giveUp) {
      markReady();
      options.onFailed?.();
      return;
    }
    failures++;
    restartTimer = setTimeout(() => {
      if (state === 'restarting') startReplacement();
    }, (options.restartBackoffMs ?? 0) * 2 ** (failures - 1));
  };

  /** While restarting a search reads as still indexing; once given up, as unavailable. */
  const emptyFor = (empty: unknown) =>
    empty === SEARCH_EMPTY ? { hits: [], total: 0, ready: false, ...(state === 'failed' ? { unavailable: true } : {}) } : empty;

  const settlePending = () => {
    for (const waiting of pending.values()) waiting.resolve(emptyFor(waiting.empty) as never);
    pending.clear();
  };

  connect(channel, false);

  const ask = <T>(empty: unknown, make: (id: number) => ToWorker): Promise<T> => {
    if (state !== 'running') return Promise.resolve(emptyFor(empty) as T);
    return new Promise<T>((resolve) => {
      const id = ++nextId;
      pending.set(id, { resolve: resolve as (value: never) => void, empty });
      channel.post(make(id));
    });
  };

  const consumer: ScanConsumer = {
    name: 'text-index',
    onEntry(entry) {
      if (entry.kind === 'file' && entry.text !== null) channel.post({ type: 'set', path: entry.path, text: entry.text });
    },
    onComplete() {
      channel.post({ type: 'ready' });
    },
  };

  return {
    consumer,
    ready,
    /** Files changed on disk, outside the app or by its own writes: the worker re-reads them. */
    applyChanges(changes: FileChange[]): void {
      if (changes.length) channel.post({ type: 'changes', changes });
    },
    search: (query: string, limit: number, verifyAll = false) => ask<SearchResult>(SEARCH_EMPTY, (id) => ({ type: 'search', id, query, limit, verifyAll })),
    searchDocuments: (query: string, limit: number) => ask<SearchResult>(SEARCH_EMPTY, (id) => ({ type: 'search', id, query, limit, documentsOnly: true })),
    snippets: (query: string, paths: WsPath[]) => ask<Record<string, SearchSnippet[]>>({}, (id) => ({ type: 'snippets', id, query, paths })),
    /** Every (term, file, count), sorted, for the drift test. */
    dump: () => ask<string[]>([], (id) => ({ type: 'dump', id })),
    /** After giving up: start a fresh worker, with a fresh allowance of automatic restarts. */
    retry(): void {
      if (state !== 'failed' || !options.restart) return;
      failures = 0;
      startReplacement();
    },
    close: () => {
      state = 'closed';
      clearTimeout(restartTimer);
      settlePending();
      markReady();
      return channel.close();
    },
  };
}

/** Marks a search's stand-in answer, filled in when the worker cannot reply. */
const SEARCH_EMPTY = Symbol('search');
