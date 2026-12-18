import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Small JSON files in the app data folder (never in the workspace). Writes are
 * atomic: temp file, then rename. Not a block: process glue for main-process state.
 */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export type JsonFile<T> = { state: 'missing' } | { state: 'ok'; value: T } | { state: 'corrupt'; backup: string | null };

/**
 * Reads a JSON file, telling a missing file from a damaged one. A file that
 * does not parse is renamed aside (`<name>.corrupt-<time>`) before anything
 * can write over it, so a bad edit or torn write never silently costs the
 * user what was in it. `backup` is null when the file could not be read or
 * moved.
 */
export async function readJsonFile<T>(file: string): Promise<JsonFile<T>> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'missing' } : { state: 'corrupt', backup: null };
  }
  try {
    return { state: 'ok', value: JSON.parse(text) as T };
  } catch {
    const backup = `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      await rename(file, backup);
      return { state: 'corrupt', backup };
    } catch {
      return { state: 'corrupt', backup: null };
    }
  }
}

const chains = new Map<string, Promise<void>>();

/** Serialized per file, so two quick writes land in order. */
export function writeJsonAtomic(file: string, value: unknown, mode?: number): Promise<void> {
  const run = async () => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(value, null, 2), mode !== undefined ? { mode } : undefined);
    await rename(tmp, file);
  };
  const next = (chains.get(file) ?? Promise.resolve()).then(run, run);
  chains.set(file, next);
  return next;
}
