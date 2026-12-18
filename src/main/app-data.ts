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
