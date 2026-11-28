import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A temp-directory workspace for main-process tests. Real files: `@parcel/watcher` needs a real file system. */
export async function tempWorkspace(files: Record<string, string | Uint8Array> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'notes-ws-')));
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, ...path.split('/'));
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }
  return { root, abs: (path: string) => join(root, ...path.split('/')), dispose: () => rm(root, { recursive: true, force: true }) };
}

const POLL_MS = 20;

/** Polls until `check` returns a value other than undefined. */
/** Shorter than the test timeout, so a miss fails with this message instead of a bare timeout. */
export async function until<T>(check: () => T | undefined, timeoutMs = 4000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = check();
    if (value !== undefined) return value;
    if (Date.now() - started > timeoutMs) throw new Error('until: timed out');
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

export const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
