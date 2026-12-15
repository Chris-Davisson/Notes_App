import { readdir, readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileChange } from '../../contracts/watcher';
import type { SearchResult, SearchSnippet } from '../../contracts/text-index';
import { agentDocument } from '../../shared/agent-path';
import { createIgnoreMatcher, WRITE_TEMP_PREFIX } from '../../shared/ignore';
import { decode } from '../../shared/text-codec';
import { SearchIndex } from './engine';
import { searchableText, type SearchLocation } from './extract';
import { isEmptyQuery, parseQuery } from './query';
import { hasPhrases, snippetsOf } from './snippets';

/**
 * Block: text-index. The worker's side (Phase 6 decision 1): the index and
 * every file read it needs, behind one message handler, so the main process's
 * event loop never tokenizes. `worker.ts` connects it to a worker thread;
 * tests call it directly.
 */
export type ToWorker =
  | { type: 'init'; root: string; caseInsensitive: boolean; textSizeLimitBytes: number; ignoreGlobs: readonly string[] }
  /** A file's text as the scanner or a write already has it. */
  | { type: 'set'; path: string; text: string }
  /** Files changed on disk: re-read, removed, or (a folder appearing) walked. */
  | { type: 'changes'; changes: FileChange[] }
  | { type: 'ready' }
  | { type: 'search'; id: number; query: string; limit: number; verifyAll?: boolean; documentsOnly?: boolean }
  | { type: 'snippets'; id: number; query: string; paths: string[] }
  | { type: 'dump'; id: number };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'search'; id: number; result: SearchResult }
  | { type: 'snippets'; id: number; result: Record<string, SearchSnippet[]> }
  | { type: 'dump'; id: number; result: string[] };

/** Phrase queries check at most this many of the best candidates' text. */
const PHRASE_CHECKS = 400;

export function createWorkerCore(post: (message: FromWorker) => void) {
  let index = new SearchIndex();
  let root = '';
  let limitBytes = Infinity;
  let ignored: (path: string) => boolean = () => false;
  let ready = false;
  /**
   * The newest search's id. A search or snippets request older than it is
   * answered empty without running: the renderer has already dropped it, and
   * running it would hold up the newer one (Phase 6 decision 6).
   */
  let newest = -1;
  /** Everything runs one at a time, in arrival order, so a search sees every change sent before it. */
  let queue: Promise<void> = Promise.resolve();
  const serial = (run: () => Promise<void> | void) => {
    queue = queue.then(run).catch((error: unknown) => console.error('text-index:', error));
  };

  const abs = (path: string) => join(root, ...path.split('/'));

  /** Return null for missing files, links, folders, binary or oversized files, as in the scanner. */
  async function read(path: string, locations?: SearchLocation[]): Promise<string | null> {
    try {
      const s = await lstat(abs(path));
      if (!s.isFile() || s.size > limitBytes) return null;
      const decoded = decode(new Uint8Array(await readFile(abs(path))));
      return decoded.kind === 'text' ? searchableText(path, decoded.text, locations) : null;
    } catch {
      return null;
    }
  }

  async function reread(path: string): Promise<void> {
    if (ignored(path) || path.split('/').pop()!.startsWith(WRITE_TEMP_PREFIX)) return;
    const text = await read(path);
    if (text === null) index.remove(path);
    else index.set(path, text);
  }

  /** A folder that appeared (moved in, or out of an ignored name): its text files. */
  async function walk(folder: string): Promise<void> {
    let names: string[];
    try {
      names = await readdir(abs(folder));
    } catch {
      return;
    }
    for (const name of names) {
      const path = folder ? `${folder}/${name}` : name;
      if (ignored(path)) continue;
      const s = await lstat(abs(path)).catch(() => null);
      if (s?.isDirectory()) await walk(path);
      else if (s?.isFile()) await reread(path);
    }
  }

  async function apply(changes: FileChange[]): Promise<void> {
    for (const c of changes) {
      if (c.type === 'delete') {
        if (!index.remove(c.path)) index.removeUnder(c.path);
      } else if (c.stat.kind === 'dir') {
        await walk(c.stat.path);
      } else {
        await reread(c.stat.path);
      }
    }
  }

  async function search({ id, query, limit, verifyAll, documentsOnly }: Extract<ToWorker, { type: 'search' }>): Promise<SearchResult> {
    const q = parseQuery(query);
    if (isEmptyQuery(q)) return { hits: [], total: 0, ready };
    let candidates = index.search(q);
    if (documentsOnly) candidates = candidates.filter((c) => agentDocument(c.path));
    let partial = false;
    if (q.phrases.length) {
      const checked = [];
      for (const [i, c] of candidates.entries()) {
        if (!documentsOnly && id < newest) return { hits: [], total: 0, ready };
        if (!verifyAll && (i >= PHRASE_CHECKS || checked.length >= limit)) {
          partial = true;
          break;
        }
        const text = await read(c.path);
        if (text !== null && hasPhrases(text, q.phrases)) checked.push(c);
      }
      candidates = checked;
    }
    return { hits: candidates.slice(0, limit).map((c) => ({ path: c.path as never, score: c.score })), total: candidates.length, ready, ...(partial ? { partial } : {}) };
  }

  async function snippets(id: number, query: string, paths: string[]): Promise<Record<string, SearchSnippet[]>> {
    const q = parseQuery(query);
    const out: Record<string, SearchSnippet[]> = {};
    for (const path of paths) {
      // A newer search arrived while this one was reading: stop, so it does not wait.
      if (id < newest) return {};
      const locations: SearchLocation[] = [];
      const text = await read(path, locations);
      out[path] = text === null ? [] : snippetsOf(text, q);
      for (const snippet of out[path]) {
        const location = locations.findLast((l) => l.line <= snippet.line);
        if (location) snippet.target = location.target;
      }
    }
    return out;
  }

  return function handle(message: ToWorker): void {
    switch (message.type) {
      case 'init':
        root = message.root;
        limitBytes = message.textSizeLimitBytes;
        ignored = createIgnoreMatcher(message.ignoreGlobs);
        index = new SearchIndex(message.caseInsensitive ? (p) => p.toLowerCase() : (p) => p);
        ready = false;
        return;
      case 'set': {
        const { path, text } = message;
        serial(() => index.set(path, searchableText(path, text)));
        return;
      }
      case 'changes': {
        const { changes } = message;
        serial(() => apply(changes));
        return;
      }
      case 'ready':
        serial(() => {
          ready = true;
          post({ type: 'ready' });
        });
        return;
      case 'search': {
        const { id } = message;
        if (!message.documentsOnly) newest = Math.max(newest, id);
        serial(async () => post({ type: 'search', id, result: !message.documentsOnly && id < newest ? { hits: [], total: 0, ready } : await search(message) }));
        return;
      }
      case 'snippets': {
        const { id, query, paths } = message;
        serial(async () => post({ type: 'snippets', id, result: id < newest ? {} : await snippets(id, query, paths) }));
        return;
      }
      case 'dump': {
        const { id } = message;
        serial(() => post({ type: 'dump', id, result: index.dump() }));
        return;
      }
    }
  };
}
