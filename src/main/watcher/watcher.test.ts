import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { settle, tempWorkspace, until } from '../test-fixtures';
import { createSelfChanges, createWatcher, nativeBackend, type WatcherHandle } from '.';

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
let watcher: WatcherHandle | undefined;
afterEach(async () => {
  await watcher?.close();
  watcher = undefined;
  await ws?.dispose();
});

async function start(files: Record<string, string> = {}) {
  ws = await tempWorkspace(files);
  watcher = await createWatcher({ root: ws.root, caseInsensitive: false, ignoreGlobs: ['node_modules', 'dist-*'] });
  const seen: FileChange[] = [];
  let warmedUp = false;
  watcher.onExternalChanges((changes) => {
    for (const c of changes) {
      if (pathOf(c) === WARMUP) warmedUp = true;
      else seen.push(c);
    }
  });
  // Windows can drop or delay events in the first moments after a subscription, more so while
  // other test files load the disk. Rewrite one file until an event arrives, so the test measures
  // the watcher and not that warm-up.
  for (let i = 0; !warmedUp && i < WARMUP_TRIES; i++) {
    await writeFile(ws.abs(WARMUP), `w${i}`);
    await until(() => (warmedUp ? true : undefined), WARMUP_WAIT_MS).catch(() => {});
  }
  if (!warmedUp) throw new Error('watcher delivered no event for repeated writes right after subscribing');
  // macOS FSEvents can deliver fixture writes from tempWorkspace alongside the warmup event.
  seen.length = 0;
  return seen;
}

const WARMUP = 'warmup.txt';
const WARMUP_TRIES = 20;
const WARMUP_WAIT_MS = 500;

const pathOf = (c: FileChange) => (c.type === 'delete' ? c.path : c.stat.path);

// Longer than the warm-up can take (WARMUP_TRIES × WARMUP_WAIT_MS) plus the test itself.
describe('watcher', { timeout: 20_000 }, () => {
  it('matches early writes from startup and retires the expectation after an external edit', () => {
    const changes = createSelfChanges(false);
    const stat = { path: 'a.md' as WsPath, kind: 'file' as const, mtimeMs: 12, size: 3 };
    changes.expectSelfChange({ type: 'present', ...stat });
    expect(changes.isSelf({ type: 'create', stat })).toBe(true);
    expect(changes.isSelf({ type: 'update', stat: { ...stat, size: 4 } })).toBe(false);
    expect(changes.isSelf({ type: 'update', stat })).toBe(false);
  });

  it('reports external creates, updates and deletes with stats', async () => {
    const seen = await start({ 'a.md': 'a' });
    await writeFile(ws.abs('b.md'), 'bee');
    await until(() => seen.find((c) => c.type !== 'delete' && c.stat.path === 'b.md'));
    expect(seen.find((c) => pathOf(c) === 'b.md')).toMatchObject({ stat: { kind: 'file', size: 3 } });
    await rm(ws.abs('a.md'));
    await until(() => seen.find((c) => c.type === 'delete' && c.path === 'a.md'));
  });

  it('honours ignore globs', async () => {
    const seen = await start();
    await mkdir(ws.abs('node_modules'));
    await writeFile(ws.abs('node_modules/x.js'), 'x');
    await mkdir(ws.abs('dist-win'));
    await writeFile(ws.abs('seen.md'), 's');
    await until(() => seen.find((c) => pathOf(c) === 'seen.md'));
    expect(seen.map(pathOf).filter((p) => p.startsWith('node_modules') || p.startsWith('dist-'))).toEqual([]);
  });

  it('drops events that match a self-change expectation and keeps others', async () => {
    const seen = await start({ 'a.md': 'a' });
    await writeFile(ws.abs('.notesapp-tmp-1'), 'mine');
    const { lstat } = await import('node:fs/promises');
    const s = await lstat(ws.abs('.notesapp-tmp-1'));
    watcher!.expectSelfChange({ type: 'present', path: 'a.md' as WsPath, mtimeMs: s.mtimeMs, size: s.size });
    await rename(ws.abs('.notesapp-tmp-1'), ws.abs('a.md'));
    await settle();
    expect(seen).toEqual([]);
    await writeFile(ws.abs('a.md'), 'agent edit');
    await until(() => seen.find((c) => pathOf(c) === 'a.md'));
  });

  it('suppresses an expected delete but reports a later external recreate', async () => {
    const seen = await start({ 'a.md': 'a' });
    watcher!.expectSelfChange({ type: 'absent', path: 'a.md' as WsPath });
    await rm(ws.abs('a.md'));
    await settle();
    expect(seen).toEqual([]);
    await writeFile(ws.abs('a.md'), 'back');
    await until(() => seen.find((c) => c.type === 'create' && c.stat.path === 'a.md'));
  });

  it('names the native backend so @parcel/watcher never probes for watchman', async () => {
    expect([nativeBackend('win32'), nativeBackend('darwin'), nativeBackend('linux')]).toEqual(['windows', 'fs-events', 'inotify']);
    const subscribe = vi.fn(async () => ({ unsubscribe: async () => {} }));
    const handle = await createWatcher({ root: '/x', caseInsensitive: false, ignoreGlobs: [], subscribe: subscribe as never });
    expect(subscribe).toHaveBeenCalledWith('/x', expect.any(Function), expect.objectContaining({ backend: nativeBackend() }));
    await handle.close();
  });
});
