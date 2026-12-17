import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { createIgnoreMatcher } from '../../shared/ignore';
import { isSafeFileName, toWsPath } from '../../shared/workspace-path';
import { statOrNull } from '../fs-stat';
import { createWritePath, type WritePath } from '../write-path';

export const marker = '.notes-sync.json';
const ignored = createIgnoreMatcher(behavior('watcherIgnoreGlobs'));
export const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export type Manifest = Map<WsPath, string>;
export interface Folder {
  list(): Promise<Manifest>;
  confirmMissing(path: WsPath): Promise<void>;
  read(path: WsPath, expected: string): Promise<Buffer>;
  apply(path: WsPath, expected: string | null, next: string | null, bytes?: Buffer): Promise<void>;
}

export function checkedPath(raw: string): WsPath {
  const path = toWsPath(raw);
  if (raw !== path || ignored(path) || path.split('/').some(name => name.startsWith('.') || !isSafeFileName(name))) {
    throw new Error('Unsupported sync path. Check the file names in this folder.');
  }
  return path;
}

export function revision(value: unknown): string {
  if (typeof value !== 'string' || (value !== 'dir' && !/^[a-f0-9]{64}$/.test(value))) throw new Error('Invalid sync revision.');
  return value;
}

export function manifest(entries: [string, string][]): Manifest {
  if (!Array.isArray(entries)) throw new Error('Invalid sync listing.');
  const result: Manifest = new Map();
  for (const [path, value] of entries) result.set(checkedPath(path), revision(value));
  return result;
}

// The cloud picker grants a second root. Enforce the same containment checks
// there and reject links anywhere in either tree, even links back into it.
export async function location(root: string, path: WsPath) {
  const absolute = join(root, checkedPath(path));
  let probe = root;
  if ((await realpath(root)).normalize('NFC') !== root.normalize('NFC')) throw new Error('Sync folder moved.');
  for (const segment of path.split('/')) {
    probe = join(probe, segment);
    const stat = await statOrNull(probe);
    if (!stat) break;
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error(`Cannot sync a link or special file at ${path}.`);
  }
  return absolute;
}

export function cloudWriter(root: string, trash: (path: string) => Promise<void>) {
  return createWritePath({
    access: { resolve: path => location(root, path) },
    caseInsensitive: true, trash, watcher: { expectSelfChange() {} },
    textSizeLimitBytes: behavior('textSizeLimitBytes'),
    renameRetryCount: behavior('renameRetryCount'),
    renameRetryBackoffMs: behavior('renameRetryBackoffMs'),
  });
}

export function diskFolder(root: string, writer: WritePath, check: () => Promise<void>): Folder {
  const cache = new Map<WsPath, { version: string; hash: string }>();
  const limit = behavior('syncFileLimitBytes');
  function checkSize(size: number, path: WsPath) {
    if (size > limit) throw new Error(`${path} exceeds the ${limit / 1048576} MiB sync limit. Move it out of the folder and retry.`);
  }

  async function walk(dir: string, entries: Manifest) {
    const abs = dir ? await location(root, checkedPath(dir)) : root;
    for (const item of await readdir(abs, { withFileTypes: true })) {
      if (item.name.startsWith('.') || ignored(item.name) || item.isSymbolicLink()) continue;
      const path = checkedPath((dir ? dir + '/' : '') + item.name.normalize('NFC'));
      if (entries.has(path)) throw new Error(`Two names match ${path}. Rename one to continue.`);
      if (item.isDirectory()) {
        entries.set(path, 'dir');
        await walk(path, entries);
      } else if (item.isFile()) {
        const file = join(abs, item.name);
        const stat = await lstat(file);
        if (!stat.isFile()) throw new Error(`File changed during sync at ${path}.`);
        checkSize(stat.size, path);
        const version = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        let cached = cache.get(path);
        if (cached?.version !== version) {
          cached = { version, hash: hash(await readFile(await location(root, path))) };
          cache.set(path, cached);
        }
        entries.set(path, cached.hash);
      }
    }
  }

  return {
    async list() {
      await check();
      const entries: Manifest = new Map();
      await walk('', entries);
      await check();
      for (const path of cache.keys()) if (!entries.has(path)) cache.delete(path);
      return entries;
    },
    async confirmMissing(path) {
      // A listing excludes links and special files. Never interpret a replacement
      // with one of those, or a concurrent recreation, as a deletion.
      await check();
      if (await statOrNull(await location(root, path))) throw new Error(`File reappeared during sync at ${path}. Retry to catch up.`);
    },
    async read(path, expected) {
      await check();
      const file = await location(root, path);
      checkSize((await lstat(file)).size, path);
      const bytes = await readFile(file);
      if (hash(bytes) !== expected) throw new Error(`File changed during sync at ${path}. Retry to catch up.`);
      return bytes;
    },
    async apply(path, expected, next, bytes) {
      await check();
      await location(root, path);
      if (expected !== null) revision(expected);
      if (next !== null) revision(next);
      if (expected === next || (expected && next && [expected, next].includes('dir'))) throw new Error(`Conflicting file types at ${path}.`);
      if (next && next !== 'dir') {
        if (!bytes || hash(bytes) !== next) throw new Error(`Invalid transfer for ${path}.`);
        checkSize(bytes.length, path);
      }
      const result = next === 'dir' ? await writer.createFolder(path, true)
        : next ? await writer.syncFile(path, bytes!, expected)
        : expected === 'dir' ? await writer.syncRemoveEmpty(path)
        : await writer.trash(path, expected!, true);
      if (!result.ok) throw new Error(`Could not sync ${path}. Check for changes, permissions or files left in the folder, then retry.`);
    },
  };
}
