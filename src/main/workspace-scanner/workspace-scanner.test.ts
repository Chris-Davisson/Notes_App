import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScannedEntry } from '../../contracts/workspace-scanner';
import { createIgnoreMatcher } from '../../shared/ignore';
import { tempWorkspace } from '../test-fixtures';
import { Scanner } from '.';

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile), readdir: vi.fn(actual.readdir) };
});

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
afterEach(() => ws?.dispose());

const make = (limit = 1000) =>
  new Scanner({ root: ws.root, caseInsensitive: false, ignored: createIgnoreMatcher(['node_modules', '.git']), textSizeLimitBytes: limit });

describe('workspace-scanner', () => {
  it('lists every entry and skips ignore globs', async () => {
    ws = await tempWorkspace({ 'a.md': 'a', 'notes/b.md': 'b', 'node_modules/x.js': 'x', '.git/HEAD': 'h' });
    const scanner = make();
    await scanner.start();
    expect(scanner.list().map((e) => `${e.kind}:${e.path}`).sort()).toEqual(['dir:notes', 'file:a.md', 'file:notes/b.md']);
  });

  it('reads each file once however many consumers are registered', async () => {
    ws = await tempWorkspace({ 'a.md': 'alpha', 'b.md': 'beta', 'big.md': 'x'.repeat(2000), 'img.png': new Uint8Array([137, 80, 0, 1]) });
    vi.mocked(readFile).mockClear();
    const seen: ScannedEntry[][] = [[], []];
    const scanner = make();
    const complete = vi.fn();
    for (const list of seen) scanner.register({ name: 'c', onEntry: (e) => void list.push(e), onComplete: complete });
    const summary = await scanner.start();
    expect(vi.mocked(readFile)).toHaveBeenCalledTimes(3);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(seen[0]).toEqual(seen[1]);
    const byPath = Object.fromEntries(seen[0]!.map((e) => [e.path, e]));
    expect(byPath['a.md']).toMatchObject({ text: 'alpha', hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(byPath['big.md']).toMatchObject({ text: null, hash: null });
    expect(byPath['img.png']).toMatchObject({ text: null, hash: expect.any(String) });
    expect(summary).toMatchObject({ entries: 4, textFiles: 2 });
  });

  it('reads nothing with no consumers', async () => {
    ws = await tempWorkspace({ 'a.md': 'a' });
    vi.mocked(readFile).mockClear();
    await make().start();
    expect(vi.mocked(readFile)).not.toHaveBeenCalled();
  });

  it('applies later changes, deleting folders with their children', async () => {
    ws = await tempWorkspace({ 'n/a.md': 'a', 'n/b.md': 'b', 'c.md': 'c' });
    const scanner = make();
    await scanner.start();
    scanner.apply([{ type: 'delete', path: 'n' as never }, { type: 'create', stat: { path: 'd.md' as never, kind: 'file', size: 1, mtimeMs: 1 } }]);
    expect(scanner.list().map((e) => e.path).sort()).toEqual(['c.md', 'd.md']);
  });

  it('reconcile reports what changed since the listing', async () => {
    ws = await tempWorkspace({ 'a.md': 'a', 'b.md': 'b' });
    const scanner = make();
    await scanner.start();
    await rm(ws.abs('a.md'));
    await writeFile(ws.abs('c.md'), 'c');
    await writeFile(ws.abs('b.md'), 'bigger b');
    const changes = await scanner.reconcile();
    expect(changes.map((c) => `${c.type} ${c.type === 'delete' ? c.path : c.stat.path}`).sort()).toEqual(['create c.md', 'delete a.md', 'update b.md']);
    expect(scanner.list().map((e) => e.path).sort()).toEqual(['b.md', 'c.md']);
  });

  it('keeps unreadable subtrees during recovery while reporting real deletes elsewhere', async () => {
    ws = await tempWorkspace({ 'notes/keep.md': 'a', 'gone.md': 'b' });
    const scanner = make();
    await scanner.start();
    await rm(ws.abs('gone.md'));
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(readdir).mockImplementationOnce(actual.readdir)
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    expect(await scanner.reconcile()).toEqual([{ type: 'delete', path: 'gone.md' }]);
    expect(scanner.list().map((e) => e.path).sort()).toEqual(['notes', 'notes/keep.md']);
    expect(await scanner.reconcile()).toEqual([]);
  });

  it('does not roll back live writes or deletions that arrived during a reconcile', async () => {
    ws = await tempWorkspace({ 'a.md': 'old', 'b.md': 'removed' });
    const scanner = make();
    await scanner.start();
    const walking = scanner.reconcile();
    const newer = { path: 'a.md' as never, kind: 'file' as const, size: 7, mtimeMs: 100 };
    scanner.apply([{ type: 'update', stat: newer }, { type: 'delete', path: 'b.md' as never }]);
    expect(await walking).toEqual([]);
    expect(scanner.list()).toEqual([newer]);
  });

  it('keeps listing the whole workspace while a reconcile is walking', async () => {
    ws = await tempWorkspace({ 'notes/a.md': 'a', 'notes/b.md': 'b', 'top.md': 't' });
    const scanner = make();
    await scanner.start();
    const walking = scanner.reconcile();
    expect(scanner.list()).toHaveLength(4);
    expect(await walking).toEqual([]);
    expect(scanner.list()).toHaveLength(4);
  });
});
