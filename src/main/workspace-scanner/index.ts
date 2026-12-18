import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileStat, Unsubscribe, WsPath, WsPathKey } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import type { ScanConsumer, ScannedEntry, ScanProgress, ScanSummary, WorkspaceScanner } from '../../contracts/workspace-scanner';
import { type IgnoreMatcher, isWriteTemp } from '../../shared/ignore';
import { decode } from '../../shared/text-codec';
import { wsDirname, wsPathKey } from '../../shared/workspace-path';
import { toFileStat } from '../fs-stat';

/**
 * Block: workspace-scanner (main). One pass over the workspace (VISION
 * Clarification 4). Listing (stat only) finishes first so the tree can render;
 * file contents are read once, and only when a consumer is registered.
 */
export interface ScannerOptions {
  /** Real path of the workspace root. */
  root: string;
  caseInsensitive: boolean;
  ignored: IgnoreMatcher;
  textSizeLimitBytes: number;
  /** The content pass waits for this (app-shell's first paint, in the app); the listing does not. */
  contentAfter?: Promise<unknown>;
  onProgress?: (progress: ScanProgress) => void;
}

/**
 * Concurrent reads during the content pass. Matches libuv's default pool of 4,
 * so a renderer read (the last open file at startup) queues behind a few reads
 * at most. 16 cost about 350 ms of `coldStart` on the 2-core VM in 1b.
 */
const READ_CONCURRENCY = 4;
/** Entries between progress events. */
const PROGRESS_EVERY = 500;

export class Scanner implements WorkspaceScanner {
  private readonly consumers = new Set<ScanConsumer>();
  private readonly entries = new Map<WsPathKey, FileStat>();
  private listedResolve!: () => void;
  /** Resolves when every entry has been listed (stat only). */
  readonly listed = new Promise<void>((r) => (this.listedResolve = r));

  constructor(private readonly options: ScannerOptions) {}

  register(consumer: ScanConsumer): Unsubscribe {
    this.consumers.add(consumer);
    return () => this.consumers.delete(consumer);
  }

  /** Every file and folder, merged with changes since the scan. */
  list(): FileStat[] {
    return [...this.entries.values()];
  }

  /** Watcher and write-path changes keep the list current. */
  apply(changes: FileChange[]): void {
    for (const change of changes) {
      if (change.type === 'delete') {
        const key = wsPathKey(change.path, this.options.caseInsensitive);
        const prefix = `${key}/`;
        for (const k of [...this.entries.keys()]) if (k === key || k.startsWith(prefix)) this.entries.delete(k);
      } else {
        this.entries.set(wsPathKey(change.stat.path, this.options.caseInsensitive), change.stat);
      }
    }
  }

  async start(): Promise<ScanSummary> {
    const started = performance.now();
    const files = await this.walk(this.entries);
    this.listedResolve();
    this.options.onProgress?.({ scanned: this.entries.size, done: this.consumers.size === 0 });

    let textFiles = 0;
    let bytesRead = 0;
    if (this.consumers.size > 0) {
      await this.options.contentAfter;
      let delivered = Promise.resolve();
      let scanned = 0;
      const deliver = (entry: ScannedEntry) => {
        delivered = delivered.then(async () => {
          for (const c of this.consumers) await c.onEntry(entry);
          if (++scanned % PROGRESS_EVERY === 0) this.options.onProgress?.({ scanned, done: false });
        });
        return delivered;
      };
      for (const e of this.entries.values()) if (e.kind === 'dir') await deliver({ ...e, text: null, hash: null });
      let next = 0;
      const worker = async () => {
        while (next < files.length) {
          const stat = files[next++]!;
          const entry = await this.read(stat);
          if (entry.text !== null) textFiles++;
          if (entry.hash !== null) bytesRead += entry.size;
          await deliver(entry);
        }
      };
      await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
      await delivered;
    }
    const summary: ScanSummary = { entries: this.entries.size, textFiles, bytesRead, durationMs: performance.now() - started };
    for (const c of this.consumers) await c.onComplete(summary);
    this.options.onProgress?.({ scanned: this.entries.size, done: true });
    return summary;
  }

  /**
   * Lists the workspace again and returns what changed since the entries were
   * last updated, already applied. Closes the gap while the watcher was still
   * subscribing after the first listing.
   */
  async reconcile(): Promise<FileChange[]> {
    // Walk into a separate map: `list()` must keep returning the full workspace meanwhile.
    const fresh = new Map<WsPathKey, FileStat>();
    const before = new Map(this.entries);
    const unreadable = new Set<WsPathKey>();
    await this.walk(fresh, unreadable);
    // A permission failure during watcher recovery is not evidence of deletion.
    const obscured = (path: WsPath): boolean => {
      if (!unreadable.size) return false;
      for (;;) {
        if (unreadable.has(wsPathKey(path, this.options.caseInsensitive))) return true;
        if (!path) return false;
        path = wsDirname(path);
      }
    };
    const changes: FileChange[] = [];
    for (const [key, stat] of fresh) {
      const old = before.get(key);
      if (old !== this.entries.get(key)) continue; // A live change supersedes the walk.
      if (!old) changes.push({ type: 'create', stat });
      else if (old.mtimeMs !== stat.mtimeMs || old.size !== stat.size) changes.push({ type: 'update', stat });
    }
    for (const [key, stat] of before) {
      if (this.entries.get(key) === stat && !fresh.has(key) && !obscured(stat.path)) changes.push({ type: 'delete', path: stat.path });
    }
    this.apply(changes);
    return changes;
  }

  private async walk(into: Map<WsPathKey, FileStat>, unreadable?: Set<WsPathKey>): Promise<FileStat[]> {
    const skipped = (path: WsPath, error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') unreadable?.add(wsPathKey(path, this.options.caseInsensitive));
    };
    const files: FileStat[] = [];
    const pending: WsPath[] = ['' as WsPath];
    while (pending.length) {
      const dir = pending.pop()!;
      let items: Dirent[];
      try {
        items = await readdir(this.absolute(dir), { withFileTypes: true });
      } catch (error) {
        skipped(dir, error);
        continue;
      }
      await Promise.all(
        items.map(async (item) => {
          // Symlinks are not followed: they could loop or leave the workspace.
          if (item.isSymbolicLink() || isWriteTemp(item.name)) return;
          const path = (dir ? `${dir}/${item.name}` : item.name).normalize('NFC') as WsPath;
          if (this.options.ignored(path)) return;
          try {
            const stat = toFileStat(path, await lstat(this.absolute(path)));
            into.set(wsPathKey(path, this.options.caseInsensitive), stat);
            if (stat.kind === 'dir') pending.push(path);
            else files.push(stat);
          } catch (error) {
            skipped(path, error);
          }
        }),
      );
    }
    return files;
  }

  private async read(stat: FileStat): Promise<ScannedEntry> {
    if (stat.size > this.options.textSizeLimitBytes) return { ...stat, text: null, hash: null };
    try {
      const bytes = await readFile(this.absolute(stat.path));
      const decoded = decode(bytes);
      return {
        ...stat,
        size: bytes.length,
        text: decoded.kind === 'text' ? decoded.text : null,
        hash: createHash('sha256').update(bytes).digest('hex'),
      };
    } catch {
      return { ...stat, text: null, hash: null };
    }
  }

  private absolute(path: WsPath): string {
    return path === '' ? this.options.root : join(this.options.root, ...path.split('/'));
  }
}
