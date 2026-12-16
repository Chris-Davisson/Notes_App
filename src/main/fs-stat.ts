import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import type { FileStat, WsPath } from '../contracts/paths';

/** lstat that returns null for a missing path. */
export async function statOrNull(absolute: string): Promise<Stats | null> {
  try {
    return await lstat(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
    throw error;
  }
}

export function toFileStat(path: WsPath, s: Stats): FileStat {
  return { path, kind: s.isDirectory() ? 'dir' : 'file', size: s.isDirectory() ? 0 : s.size, mtimeMs: s.mtimeMs, ...(s.birthtimeMs > 0 ? { birthtimeMs: s.birthtimeMs } : {}) };
}
