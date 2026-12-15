import { Worker } from 'node:worker_threads';
import type { WsPath } from '../../contracts/paths';
import type { SearchResult, SearchSnippet } from '../../contracts/text-index';
import type { FileChange } from '../../contracts/watcher';
import type { ScanConsumer } from '../../contracts/workspace-scanner';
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
  close(): Promise<void>;
}

export interface TextIndexOptions {
  root: string;
  caseInsensitive: boolean;
  textSizeLimitBytes: number;
  ignoreGlobs: readonly string[];
  /** The worker thread, or a stand-in (tests run the worker core in process). */
  channel: TextIndexChannel;
  onReady?(): void;
}

export type TextIndex = ReturnType<typeof createTextIndex>;

/** A worker thread running `scriptPath` (`text-index-worker.cjs`). */
export function workerChannel(scriptPath: string): TextIndexChannel {
  const worker = new Worker(scriptPath);
  worker.unref();
  worker.on('error', (error) => console.error('text-index worker failed', error));
  return {
    post: (message) => worker.postMessage(message),
    onMessage: (listener) => worker.on('message', listener),
    close: async () => {
      await worker.terminate();
    },
  };
}

export function createTextIndex(options: TextIndexOptions) {
  const { channel } = options;
  let nextId = 0;
  const pending = new Map<number, (value: never) => void>();
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  channel.onMessage((message) => {
    if (message.type === 'ready') {
      performance.mark('text-index:ready');
      markReady();
      options.onReady?.();
      return;
    }
    const resolve = pending.get(message.id);
    pending.delete(message.id);
    resolve?.(message.result as never);
  });
  channel.post({ type: 'init', root: options.root, caseInsensitive: options.caseInsensitive, textSizeLimitBytes: options.textSizeLimitBytes, ignoreGlobs: options.ignoreGlobs });

  const ask = <T>(make: (id: number) => ToWorker): Promise<T> =>
    new Promise<T>((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve as (value: never) => void);
      channel.post(make(id));
    });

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
    search: (query: string, limit: number, verifyAll = false) => ask<SearchResult>((id) => ({ type: 'search', id, query, limit, verifyAll })),
    searchDocuments: (query: string, limit: number) => ask<SearchResult>((id) => ({ type: 'search', id, query, limit, documentsOnly: true })),
    snippets: (query: string, paths: WsPath[]) => ask<Record<string, SearchSnippet[]>>((id) => ({ type: 'snippets', id, query, paths })),
    /** Every (term, file, count), sorted, for the drift test. */
    dump: () => ask<string[]>((id) => ({ type: 'dump', id })),
    close: () => channel.close(),
  };
}
