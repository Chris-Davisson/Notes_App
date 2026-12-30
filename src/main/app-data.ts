import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { logDiagnostic } from './diagnostics';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Small JSON files in the app data folder (never in the workspace). Writes are
 * atomic: temp file, then rename. Not a block: process glue for main-process state.
 */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  const read = await readJsonFile<T>(file);
  if (read.state === 'ok') {
    if (!isPlainObject(fallback) || isPlainObject(read.value)) return read.value;
    // Valid JSON of the wrong shape (e.g. `null` or `[]` where an object is expected).
    reportDamaged({ file, backup: await moveAside(file) });
    return fallback;
  }
  if (read.state === 'missing') return fallback;
  // Damaged or unreadable: keep it aside so the next write cannot destroy it, and say so.
  reportDamaged({ file, backup: read.state === 'corrupt' ? read.backup : await moveAside(file) });
  return fallback;
}

/** An app data file that could not be read: `backup` is where it was moved, or null if it is still in place. */
export interface DamagedFile {
  file: string;
  backup: string | null;
}

const damaged: DamagedFile[] = [];
const damagedListeners = new Set<(entry: DamagedFile) => void>();

/** Logs a damaged app data file and tells whoever shows notices (the app window). */
export function reportDamaged(entry: DamagedFile): void {
  damaged.push(entry);
  logDiagnostic('damaged-app-data', entry);
  for (const listener of damagedListeners) listener(entry);
}

/** Every damaged file so far, then each new one. */
export function onDamaged(listener: (entry: DamagedFile) => void): () => void {
  for (const entry of damaged) listener(entry);
  damagedListeners.add(listener);
  return () => damagedListeners.delete(listener);
}

export type JsonFile<T> =
  | { state: 'missing' }
  | { state: 'ok'; value: T }
  /** Did not parse; moved aside to `backup` (null when the move failed, so the file is still there). */
  | { state: 'corrupt'; backup: string | null }
  /** Exists but could not be read (permissions, a lock): still in place, contents unknown. */
  | { state: 'unreadable' };

/**
 * Reads a JSON file, telling a missing file from a damaged or unreadable one.
 * A file that does not parse is moved aside (`moveAside`) before anything can
 * write over it, so a bad edit or torn write never silently costs the user
 * what was in it.
 */
export async function readJsonFile<T>(file: string): Promise<JsonFile<T>> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable' };
  }
  try {
    return { state: 'ok', value: JSON.parse(text) as T };
  } catch {
    return { state: 'corrupt', backup: await moveAside(file) };
  }
}

/** Renames `file` to `<file>.corrupt-<time>-<id>` beside it; the new path, or null if it could not be moved. */
export async function moveAside(file: string): Promise<string | null> {
  const backup = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`;
  try {
    await rename(file, backup);
    return backup;
  } catch {
    return null;
  }
}

const chains = new Map<string, Promise<void>>();

/** Serialized per file, so two quick writes land in order. */
export function writeJsonAtomic(file: string, value: unknown, mode?: number): Promise<void> {
  const run = async () => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(value, null, 2), mode !== undefined ? { mode } : undefined);
      await rename(tmp, file);
    } catch (error) {
      await unlink(tmp).catch(() => {});
      throw error;
    }
  };
  const next = (chains.get(file) ?? Promise.resolve()).then(run, run);
  chains.set(file, next);
  return next;
}
