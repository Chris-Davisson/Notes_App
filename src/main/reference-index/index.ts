import { createHash } from 'node:crypto';
import { lstat, open, readFile } from 'node:fs/promises';
import type { WsPath, WsPathKey } from '../../contracts/paths';
import type { BrokenReference, MovePlan, MovePlanFile, Reference, ReferenceKind, ReferenceLocation } from '../../contracts/reference-index';
import type { FileChange } from '../../contracts/watcher';
import type { ScanConsumer, ScannedEntry } from '../../contracts/workspace-scanner';
import type { MutationHooks } from '../../contracts/write-path';
import { parseCanvas } from '../../shared/canvas-format';
import { isTaskBoard } from '../../shared/kanban-format/tasks';
import { linkText, resolveCanvasTarget, resolveLinkTarget, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';
import type { Relocate, RewriteResult } from '../../shared/references/rewrite';
import { scanHtml, scanMarkdown, sourceType, type SourceType } from '../../shared/references/scan';
import { decode } from '../../shared/text-codec';
import { wsBasename, wsIsWithin, wsPathKey } from '../../shared/workspace-path';

/**
 * Block: reference-index (main). Target path → every reference to it (VISION
 * Clarification 7). Fed by the workspace-scanner pass, then kept current from
 * watcher changes and the app's own writes, which are re-read in the
 * background. Detects moves made outside the app with tombstones.
 */
export interface ReferenceIndexOptions {
  access: { resolve(path: WsPath, mode?: 'existing' | 'new'): Promise<string> };
  caseInsensitive: boolean;
  textSizeLimitBytes: number;
  largeFileHashEdgeBytes: number;
  tombstoneWindowMs: number;
  tombstoneMinBytes: number;
  /** References changed; renderer panels re-query. */
  onChanged?(): void;
  /** Moves detected outside the app, one window's worth at a time. */
  onMovedOutside?(moves: { from: WsPath; to: WsPath }[]): void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

interface StoredRef extends ReferenceLocation {
  /** Path references: where it points, whether or not that exists. Wikilinks: null. */
  target: WsPath | null;
}

interface FileInfo {
  path: WsPath;
  dir: boolean;
  size: number;
  /** sha256 of the bytes (files within the text limit) or of size plus head and tail (larger files). */
  hash: string | null;
}

/** A file one source rewrite touches: where it was before the move and where it is after. */
export interface RewriteSource {
  oldPath: WsPath;
  newPath: WsPath;
  type: Exclude<SourceType, null>;
}

/** Sources per yield while re-reading changed files. */
const DRAIN_CHUNK = 16;

/** md-bridge (remark) loads on first use: rewrites and the Broken References check, never startup. */
const loadRewrite = () => import('../../shared/references/rewrite');
const loadLinks = () => import('../../shared/md-bridge/links');
type RewriteModule = Awaited<ReturnType<typeof loadRewrite>>;

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export type ReferenceIndex = ReturnType<typeof createReferenceIndex>;

export function createReferenceIndex(options: ReferenceIndexOptions) {
  const ci = options.caseInsensitive;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const key = (path: WsPath): WsPathKey => wsPathKey(path, ci);

  const files = new Map<WsPathKey, FileInfo>();
  const taskBoards = new Map<WsPathKey, WsPath>();
  const names = new Map<string, Set<WsPathKey>>();
  const sources = new Map<WsPathKey, { path: WsPath; refs: StoredRef[] }>();
  const byTarget = new Map<WsPathKey, Set<StoredRef>>();
  const byWiki = new Map<string, Set<StoredRef>>();
  /** Files to re-read: their content changed, or their path did. `text` when the write handed it over. */
  const dirty = new Map<WsPathKey, { path: WsPath; text?: string }>();
  /** External creates waiting for their hash to join move matching. */
  const externalCreates = new Set<WsPathKey>();

  let scanned!: () => void;
  const ready = new Promise<void>((resolve) => (scanned = resolve));
  let closed = false;
  const changed = () => options.onChanged?.();

  // ---- files ----------------------------------------------------------------

  function addFile(info: FileInfo) {
    const k = key(info.path);
    const old = files.get(k);
    files.set(k, info);
    if (!old) for (const n of wikiKeys(info.path)) (names.get(n) ?? names.set(n, new Set()).get(n)!).add(k);
  }

  function removeFile(k: WsPathKey) {
    taskBoards.delete(k);
    const info = files.get(k);
    if (!info) return;
    files.delete(k);
    for (const n of wikiKeys(info.path)) names.get(n)?.delete(k);
    removeSource(k);
  }

  const within = (path: WsPath, ancestor: WsPath) => wsIsWithin(path, ancestor, ci);
  const keysWithin = (path: WsPath) => [...files.values()].filter((f) => within(f.path, path)).map((f) => key(f.path));

  // ---- sources --------------------------------------------------------------

  function removeSource(k: WsPathKey) {
    const s = sources.get(k);
    if (!s) return;
    sources.delete(k);
    for (const ref of s.refs) {
      if (ref.target) byTarget.get(key(ref.target))?.delete(ref);
      if (ref.kind === 'wikiLink') byWiki.get(wikiLookupKey(ref.raw))?.delete(ref);
    }
  }

  function setSource(path: WsPath, refs: StoredRef[]) {
    const k = key(path);
    removeSource(k);
    if (refs.length === 0) return;
    sources.set(k, { path, refs });
    for (const ref of refs) {
      if (ref.target) (byTarget.get(key(ref.target)) ?? byTarget.set(key(ref.target), new Set()).get(key(ref.target))!).add(ref);
      if (ref.kind === 'wikiLink') {
        const w = wikiLookupKey(ref.raw);
        (byWiki.get(w) ?? byWiki.set(w, new Set()).get(w)!).add(ref);
      }
    }
  }

  /** References in one file's text, by its extension. */
  function extract(path: WsPath, text: string): StoredRef[] {
    if (isTaskBoard(path, text)) taskBoards.set(key(path), path);
    else taskBoards.delete(key(path));
    const type = sourceType(path);
    if (type === 'canvas') {
      const parsed = parseCanvas(text);
      if (!parsed.ok) return [];
      return parsed.canvas.fileRefs.map((r) => ({ source: path, kind: 'canvasFile' as const, raw: r.file, range: r.range, nodeId: r.nodeId, target: resolveCanvasTarget(r.file) }));
    }
    const scanned = type === 'markdown' ? scanMarkdown(text) : type === 'html' ? scanHtml(text) : [];
    return scanned.map((r) => ({ source: path, kind: r.kind, raw: r.raw, range: r.range, target: r.kind === 'wikiLink' ? null : resolveLinkTarget(path, r.raw) }));
  }

  // ---- resolution -----------------------------------------------------------

  /** The files a wikilink could mean: by name, narrowed by its folders when it has any. */
  function wikiCandidates(raw: string, fileKeys: Map<string, Set<WsPathKey>> = names, fileMap: Map<WsPathKey, FileInfo> = files): WsPath[] {
    const out: WsPath[] = [];
    const want = raw.toLowerCase().replace(/^\/+/, '');
    for (const k of fileKeys.get(wikiLookupKey(raw)) ?? []) {
      const f = fileMap.get(k);
      if (!f || f.dir) continue;
      const p = f.path.toLowerCase();
      if (!want.includes('/') || p === want || p.endsWith(`/${want}`) || p === `${want}.md` || p.endsWith(`/${want}.md`)) out.push(f.path);
    }
    return out;
  }

  function resolveRef(ref: StoredRef): Reference {
    if (ref.kind === 'wikiLink') {
      const c = wikiCandidates(ref.raw);
      return { ...strip(ref), target: c.length === 1 ? c[0]! : null, status: c.length === 1 ? 'ok' : c.length > 1 ? 'ambiguous' : 'broken' };
    }
    const hit = ref.target ? files.get(key(ref.target)) : undefined;
    return { ...strip(ref), target: hit ? hit.path : null, status: hit ? 'ok' : 'broken' };
  }

  const strip = (ref: StoredRef): ReferenceLocation => ({ source: ref.source, kind: ref.kind, raw: ref.raw, range: ref.range, ...(ref.nodeId ? { nodeId: ref.nodeId } : {}) });

  /** A wikilink resolver over the current file set, unaffected by later changes (a move about to run). */
  function snapshotWiki(): (raw: string) => WsPath | null {
    const fileMap = new Map(files);
    const fileKeys = new Map([...names].map(([n, set]) => [n, new Set(set)]));
    return (raw) => {
      const c = wikiCandidates(raw, fileKeys, fileMap);
      return c.length === 1 ? c[0]! : null;
    };
  }

  // ---- background re-reads ----------------------------------------------------

  async function contentHash(absolute: string, size: number, bytes?: Uint8Array): Promise<string | null> {
    if (bytes) return sha256(bytes);
    if (size <= options.textSizeLimitBytes) return sha256(await readFile(absolute));
    // VISION Clarification 7: large binaries hash by size plus head and tail.
    const edge = options.largeFileHashEdgeBytes;
    const handle = await open(absolute, 'r');
    try {
      const head = Buffer.alloc(Math.min(edge, size));
      const tail = Buffer.alloc(Math.min(edge, size));
      await handle.read(head, 0, head.length, 0);
      await handle.read(tail, 0, tail.length, size - tail.length);
      return sha256(Buffer.concat([Buffer.from(`${size}:`), head, tail]));
    } finally {
      await handle.close();
    }
  }

  async function reread(path: WsPath, text?: string) {
    const k = key(path);
    let absolute: string;
    try {
      absolute = await options.access.resolve(path);
    } catch {
      return;
    }
    const s = await lstat(absolute).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) {
      addFile({ path, dir: true, size: 0, hash: null });
      return;
    }
    if (!s.isFile()) return;
    let bytes: Uint8Array | undefined;
    let body = text;
    if (s.size <= options.textSizeLimitBytes) {
      bytes = await readFile(absolute).catch(() => undefined);
      if (bytes && body === undefined) {
        const d = decode(bytes);
        body = d.kind === 'text' ? d.text : undefined;
      }
    }
    const hash = await contentHash(absolute, s.size, bytes).catch(() => null);
    addFile({ path, dir: false, size: s.size, hash });
    if (sourceType(path) && body !== undefined) setSource(path, extract(path, body));
    else {
      taskBoards.delete(k);
      removeSource(k);
    }
    if (externalCreates.delete(k) && hash && s.size > options.tombstoneMinBytes) moves.create(path, hash);
  }

  let draining: Promise<void> | null = null;
  /** Re-reads every dirty file, yielding between chunks. Queries await it, so they never see stale references. */
  function drain(): Promise<void> {
    draining ??= (async () => {
      let any = false;
      while (dirty.size && !closed) {
        const batch = [...dirty.values()].slice(0, DRAIN_CHUNK);
        for (const d of batch) dirty.delete(key(d.path));
        await Promise.all(batch.map((d) => reread(d.path, d.text)));
        any = true;
        await nextTurn();
      }
      if (any) changed();
    })().finally(() => (draining = null));
    return draining;
  }

  const markDirty = (path: WsPath, text?: string) => {
    dirty.set(key(path), text === undefined ? { path } : { path, text });
    void drain();
  };

  // ---- moves made outside the app (VISION Clarification 7) --------------------

  const moves = (() => {
    interface Group {
      firstAt: number;
      deletes: WsPath[];
      creates: WsPath[];
    }
    const groups = new Map<string, Group>();
    let timer: unknown = null;

    const group = (hash: string) => {
      let g = groups.get(hash);
      if (!g) groups.set(hash, (g = { firstAt: now(), deletes: [], creates: [] }));
      schedule();
      return g;
    };

    function schedule() {
      if (timer !== null || groups.size === 0) return;
      const first = Math.min(...[...groups.values()].map((g) => g.firstAt));
      timer = setTimer(settle, Math.max(0, first + options.tombstoneWindowMs - now()));
    }

    /** Groups whose window has closed: exactly one delete and one create of the same content is a move. */
    function settle() {
      timer = null;
      const matched: { from: WsPath; to: WsPath }[] = [];
      for (const [hash, g] of groups) {
        if (now() - g.firstAt < options.tombstoneWindowMs) continue;
        groups.delete(hash);
        const [from] = g.deletes;
        const [to] = g.creates;
        if (g.deletes.length === 1 && g.creates.length === 1 && from && to && from !== to) matched.push({ from, to });
      }
      if (matched.length && !closed) options.onMovedOutside?.(matched);
      schedule();
    }

    return {
      delete(info: FileInfo) {
        if (!info.dir && info.hash && info.size > options.tombstoneMinBytes) group(info.hash).deletes.push(info.path);
      },
      create(path: WsPath, hash: string) {
        group(hash).creates.push(path);
      },
      close() {
        if (timer !== null) clearTimer(timer);
        timer = null;
        groups.clear();
      },
    };
  })();

  // ---- changes --------------------------------------------------------------

  /**
   * Watcher changes (`external`) and the app's own mutations (`self`). Deletes
   * apply at once; creates and updates are re-read in the background.
   * External deletes and creates also feed move detection.
   */
  function applyChanges(changes: readonly FileChange[], origin: 'self' | 'external') {
    let removed = false;
    for (const c of changes) {
      if (c.type === 'delete') {
        for (const k of keysWithin(c.path)) {
          const info = files.get(k)!;
          if (origin === 'external') moves.delete(info);
          removeFile(k);
          dirty.delete(k);
          removed = true;
        }
      } else if (c.stat.kind === 'dir') {
        addFile({ path: c.stat.path, dir: true, size: 0, hash: null });
      } else {
        const k = key(c.stat.path);
        if (origin === 'external' && c.type === 'create') externalCreates.add(k);
        if (!dirty.has(k)) markDirty(c.stat.path);
      }
    }
    if (removed) changed();
  }

  // ---- move planning ----------------------------------------------------------

  /** Every source a move from `from` to `to` may need to rewrite, with its path before and after. */
  function affectedSources(relocate: Relocate, isMoved: (p: WsPath) => boolean, wikiBefore: (raw: string) => WsPath | null): RewriteSource[] {
    const out = new Map<WsPathKey, RewriteSource>();
    const add = (path: WsPath) => {
      const type = sourceType(path);
      if (type && !out.has(key(path))) out.set(key(path), { oldPath: path, newPath: relocate(path) ?? path, type });
    };
    for (const refs of byTarget.values()) for (const ref of refs) if (ref.target && isMoved(ref.target)) add(ref.source);
    for (const refs of byWiki.values()) {
      for (const ref of refs) {
        const t = wikiBefore(ref.raw);
        if (t && isMoved(t)) add(ref.source);
      }
    }
    // A moved note's own relative links change too.
    for (const s of sources.values()) {
      if (isMoved(s.path) && s.refs.some((r) => r.kind !== 'canvasFile' && r.kind !== 'wikiLink' && !r.raw.startsWith('/'))) add(s.path);
    }
    return [...out.values()];
  }

  /** The rewrite of one source's text, for planning and for the operation itself. */
  function rewrite(rw: RewriteModule, text: string, src: RewriteSource, relocate: Relocate, wikiBefore: (raw: string) => WsPath | null): RewriteResult {
    if (src.type === 'html') return rw.rewriteHtmlImages(text, src.oldPath, src.newPath, relocate);
    if (src.type === 'canvas') return rw.rewriteCanvas(text, relocate);
    return rw.rewriteMarkdown(text, {
      oldPath: src.oldPath,
      newPath: src.newPath,
      relocate,
      wikiTarget: (raw) => {
        const t = wikiBefore(raw);
        return t ? relocate(t) : null;
      },
    });
  }

  /** Count affected HTML links so the preview can also list those left alone. */
  function htmlChanges(src: RewriteSource, relocate: Relocate): number {
    const refs = sources.get(key(src.oldPath))?.refs ?? [];
    let n = 0;
    for (const ref of refs) {
      if (!ref.target) continue;
      if (linkText(src.newPath, relocate(ref.target) ?? ref.target, ref.raw, false) !== ref.raw) n++;
    }
    return n;
  }

  const mover = (from: WsPath, to: WsPath): { relocate: Relocate; isMoved: (p: WsPath) => boolean } => ({
    isMoved: (p) => within(p, from),
    relocate: (p) => (within(p, from) ? ((to + p.slice(from.length)) as WsPath) : null),
  });

  // ---- public ---------------------------------------------------------------

  const consumer: ScanConsumer = {
    name: 'reference-index',
    onEntry(entry: ScannedEntry) {
      addFile({ path: entry.path, dir: entry.kind === 'dir', size: entry.size, hash: entry.hash });
      if (entry.kind === 'file' && entry.text !== null && sourceType(entry.path)) setSource(entry.path, extract(entry.path, entry.text));
      // Larger files are hashed later, by head and tail, for move detection.
      if (entry.kind === 'file' && entry.hash === null && entry.size > options.textSizeLimitBytes) dirty.set(key(entry.path), { path: entry.path });
    },
    onComplete() {
      scanned();
      void drain();
      changed();
    },
  };

  const hooks: Pick<MutationHooks, 'afterWrite' | 'afterMove'> = {
    async afterWrite(path, text) {
      markDirty(path, text);
    },
    async afterMove(from, to) {
      const { relocate } = mover(from, to);
      for (const k of keysWithin(from)) {
        const info = files.get(k)!;
        removeFile(k);
        dirty.delete(k);
        const moved = relocate(info.path)!;
        addFile({ ...info, path: moved });
        // Its references resolve from the new folder now: re-read.
        if (!info.dir && sourceType(moved)) dirty.set(key(moved), { path: moved });
      }
      void drain();
    },
  };

  async function settled() {
    await ready;
    while (dirty.size || draining) await drain();
  }

  return {
    consumer,
    hooks,
    applyChanges,
    /** Resolves after the scan and every pending re-read. */
    settled,

    async taskBoards(): Promise<WsPath[]> {
      await settled();
      return [...taskBoards.values()].sort((a, b) => a.localeCompare(b));
    },

    async incoming(path: WsPath): Promise<Reference[]> {
      await settled();
      const out = [...(byTarget.get(key(path)) ?? [])].map(resolveRef).filter((r) => r.status === 'ok');
      for (const n of wikiKeys(path)) {
        for (const ref of byWiki.get(n) ?? []) {
          const r = resolveRef(ref);
          if (r.target && key(r.target) === key(path)) out.push(r);
        }
      }
      return out;
    },

    /** Every reference `path` makes, resolved. */
    async outgoing(path: WsPath): Promise<Reference[]> {
      await settled();
      return (sources.get(key(path))?.refs ?? []).map(resolveRef);
    },

    /**
     * Boards whose file nodes show `path`, as the index knows them: each board
     * and the ids of those nodes. The board's edges are read from its text by
     * the caller, so the index keeps no second copy of every board.
     */
    async boardsShowing(path: WsPath): Promise<{ board: WsPath; nodeIds: string[] }[]> {
      await settled();
      const byBoard = new Map<WsPathKey, { board: WsPath; nodeIds: string[] }>();
      for (const ref of byTarget.get(key(path)) ?? []) {
        if (ref.kind !== 'canvasFile' || !ref.nodeId) continue;
        const k = key(ref.source);
        const entry = byBoard.get(k) ?? { board: ref.source, nodeIds: [] };
        entry.nodeIds.push(ref.nodeId);
        byBoard.set(k, entry);
      }
      return [...byBoard.values()];
    },

    /** Broken and ambiguous references in `.md` and `.canvas` files, confirmed by md-bridge, with name-matched suggestions. */
    async broken(read: (path: WsPath) => Promise<string | null>): Promise<BrokenReference[]> {
      await settled();
      const bySource = new Map<WsPathKey, Reference[]>();
      for (const s of sources.values()) {
        if (sourceType(s.path) === 'html') continue;
        const bad = s.refs.map(resolveRef).filter((r) => r.status !== 'ok');
        if (bad.length) bySource.set(key(s.path), bad);
      }
      const out: BrokenReference[] = [];
      for (const refs of bySource.values()) {
        const source = refs[0]!.source;
        let confirmed = refs;
        if (sourceType(source) === 'markdown') {
          // The fast scanner errs toward finding too much; keep only what md-bridge also finds.
          const text = await read(source);
          const { extractLinks } = await loadLinks();
          const real = new Set(text === null ? [] : extractLinks(text).map((l) => l.target));
          confirmed = refs.filter((r) => real.has(r.raw));
        }
        for (const r of confirmed) out.push({ ...strip(r), status: r.status as 'broken' | 'ambiguous', suggestions: suggest(r) });
      }
      return out.sort((a, b) => a.source.localeCompare(b.source) || a.raw.localeCompare(b.raw));
    },

    /** What an in-app move would rewrite (VISION Clarification 7). `read` returns a file's current text. */
    async planMove(from: WsPath, to: WsPath, skip: readonly WsPath[], read: (path: WsPath) => Promise<string | null>): Promise<MovePlan> {
      await settled();
      const rw = await loadRewrite();
      const { relocate, isMoved } = mover(from, to);
      const wikiBefore = snapshotWiki();
      const skipped = new Set(skip.map(key));
      const plan: MovePlan = { rewrites: [], listedOnly: [], skipped: [] };
      for (const src of affectedSources(relocate, isMoved, wikiBefore)) {
        const text = await read(src.oldPath);
        if (text === null) continue;
        const r = rewrite(rw, text, src, relocate, wikiBefore);
        if (src.type === 'html') {
          const links = htmlChanges(src, relocate) - r.changed;
          if (links > 0) plan.listedOnly.push({ path: src.oldPath, links });
        }
        const entry: MovePlanFile = { path: src.oldPath, links: r.changed + r.unlocatable };
        if (entry.links === 0) continue;
        if (skipped.has(key(src.oldPath))) plan.skipped.push({ ...entry, reason: 'unsavedEdits' });
        else {
          if (r.changed) plan.rewrites.push({ path: src.oldPath, links: r.changed });
          if (r.unlocatable) plan.skipped.push({ path: src.oldPath, links: r.unlocatable, reason: 'unlocatable' });
        }
      }
      return plan;
    },

    /**
     * The sources to rewrite for one or more moves, decided before the moves
     * run (wikilinks resolve against the files as they were), and the
     * function that rewrites one of them.
     */
    async prepareRewrite(movesToRun: { from: WsPath; to: WsPath }[], movedAlready = false) {
      const rw = await loadRewrite();
      const movers = movesToRun.map((m) => mover(m.from, m.to));
      const relocate: Relocate = (p) => movers.reduce<WsPath | null>((hit, m) => hit ?? m.relocate(p), null);
      const isMoved = (p: WsPath) => movers.some((m) => m.isMoved(p));
      const wikiBefore = snapshotWiki();
      let targets = affectedSources(relocate, isMoved, wikiBefore);
      if (movedAlready) {
        // Outside moves: the index already shows the files at their new paths, and each moved note's references were re-read from there.
        targets = targets.filter((t) => !isMoved(t.oldPath));
        for (const m of movesToRun) {
          const type = sourceType(m.to);
          if (type === 'markdown') targets.push({ oldPath: m.from, newPath: m.to, type });
        }
      }
      return {
        sources: targets,
        rewrite: (text: string, src: RewriteSource) => rewrite(rw, text, src, relocate, wikiBefore),
      };
    },

    /** The file a wikilink resolves to now, or null. */
    resolveWiki(raw: string): WsPath | null {
      const c = wikiCandidates(raw);
      return c.length === 1 ? c[0]! : null;
    },

    close() {
      closed = true;
      moves.close();
    },
  };

  function suggest(ref: Reference): WsPath[] {
    const name = ref.kind === 'wikiLink' ? wikiLookupKey(ref.raw) : wsBasename(decodeName(ref.raw)).toLowerCase();
    const out = new Set<WsPath>();
    for (const k of names.get(name) ?? []) {
      const f = files.get(k);
      if (f && !f.dir) out.add(f.path);
    }
    return [...out].sort();
  }
}

function decodeName(raw: string): WsPath {
  const path = raw.replace(/[#?].*$/s, '');
  try {
    return decodeURIComponent(path) as WsPath;
  } catch {
    return path as WsPath;
  }
}

export type { ReferenceKind };
