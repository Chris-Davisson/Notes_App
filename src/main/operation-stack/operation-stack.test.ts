import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OperationSummary } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { createIgnoreMatcher } from '../../shared/ignore';
import { Access } from '../access';
import { createHistory, type History } from '../history';
import { tempWorkspace } from '../test-fixtures';
import { Scanner } from '../workspace-scanner';
import { createWritePath } from '../write-path';
import { createOperationStack } from '.';

const p = (s: string) => s as WsPath;
const LIMIT = 1000;
let ws: Awaited<ReturnType<typeof tempWorkspace>>;
let appData: string;
let history: History;
afterEach(async () => {
  await history?.close();
  await ws?.dispose();
  if (appData) await rm(appData, { recursive: true, force: true });
});

async function makeWritable(absolute: string): Promise<void> {
  const s = await lstat(absolute);
  if (!s.isDirectory()) return;
  await chmod(absolute, 0o755);
  for (const name of await readdir(absolute)) await makeWritable(join(absolute, name));
}

async function setup(files: Record<string, string | Uint8Array>, trashUndoMaxBytes?: number) {
  ws = await tempWorkspace(files);
  appData = await mkdtemp(join(tmpdir(), 'notes-ops-'));
  const access = await Access.create({ registryFile: join(appData, 'reg.json'), caseInsensitive: false });
  await access.open(ws.root);
  const ignored = createIgnoreMatcher([]);
  history = createHistory({
    dir: join(appData, 'history'),
    access,
    caseInsensitive: false,
    ignored,
    textSizeLimitBytes: LIMIT,
    sessionIdleMs: 1,
    sessionIntervalMs: 1,
    maxBytes: 1_000_000,
  });
  const scanner = new Scanner({ root: ws.root, caseInsensitive: false, ignored, textSizeLimitBytes: LIMIT });
  scanner.register(history.consumer);
  await scanner.start();
  await history.ready;
  const writePath = createWritePath({
    access,
    hooks: history.hooks,
    watcher: { expectSelfChange: () => {} },
    // Like the system Trash, which moves an item whatever the permissions inside it.
    trash: async (absolute) => {
      await makeWritable(absolute);
      await rm(absolute, { recursive: true });
    },
    textSizeLimitBytes: LIMIT,
    renameRetryCount: 1,
    renameRetryBackoffMs: 1,
    caseInsensitive: false,
  });
  const lists: OperationSummary[][] = [];
  let n = 0;
  const ops = createOperationStack({ writePath, history, access, trashUndoMaxBytes, newId: () => `op${++n}`, onChanged: (list) => lists.push(list) });
  /** Changes a file's content and pushes its mtime forward, as an agent would. */
  const agent = async (path: string, text: string) => {
    await writeFile(ws.abs(path), text);
    const later = new Date(Date.now() + 10_000);
    await utimes(ws.abs(path), later, later);
  };
  const exists = (path: string) => stat(ws.abs(path)).then(() => true, () => false);
  return { ops, lists, agent, exists };
}

describe('operation-stack', () => {
  it('replays a rename and delete in sequence, including original bytes and Deleted Files history', async () => {
    const original = '\ufeff# Title\r\nNote\r\n';
    const { ops, exists } = await setup({ 'original.md': original });
    const name = p('renamed.md');
    await ops.move(p('original.md'), name);
    expect(await ops.trash(name)).toMatchObject({ ok: true, operation: { kind: 'trash', touched: [name], undone: false } });
    expect(await exists(name)).toBe(false);
    expect(await history.listDeleted()).toMatchObject([{ path: name }]);
    expect(await ops.undo('op2', false)).toEqual({ ok: true });
    expect(await readFile(ws.abs(name), 'utf8')).toBe(original);
    expect(await history.listDeleted()).toEqual([]);
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await readFile(ws.abs('original.md'), 'utf8')).toBe(original);
    expect(await ops.redo('op1', false)).toEqual({ ok: true });
    expect(await ops.redo('op2', false)).toEqual({ ok: true });
    expect(await exists(name)).toBe(false);
  });

  it('never replaces a newly created file or re-trashes an edited file, even with force', async () => {
    const binary = Buffer.from([0, 255, 1]);
    const name = p('data.bin');
    const { ops } = await setup({ [name]: binary });
    await ops.trash(name);
    await writeFile(ws.abs(name), 'replacement');
    expect(await ops.undo('op1', true)).toMatchObject({ ok: false, reason: 'changedSince' });
    expect(await readFile(ws.abs(name), 'utf8')).toBe('replacement');
    await rm(ws.abs(name));
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await readFile(ws.abs(name))).toEqual(binary);
    const { atime, mtime } = await stat(ws.abs(name));
    await writeFile(ws.abs(name), 'new');
    await utimes(ws.abs(name), atime, mtime);
    expect(await ops.redo('op1', true)).toMatchObject({ ok: false, reason: 'changedSince' });
    expect(await readFile(ws.abs(name), 'utf8')).toBe('new');
    expect(ops.list()[0]?.undone).toBe(true);
  });

  it('restores an entire folder as one operation and refuses to trash new descendants on redo', async () => {
    const { ops, exists } = await setup({ 'dir/sub/a.md': 'A', 'dir/photo.png': Buffer.from([0, 128]) });
    await mkdir(ws.abs('dir/empty'));
    expect(await ops.trash(p('dir'))).toMatchObject({ ok: true, operation: { kind: 'trash' } });
    expect(await exists('dir')).toBe(false);
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await exists('dir/empty')).toBe(true);
    expect(await readFile(ws.abs('dir/sub/a.md'), 'utf8')).toBe('A');
    expect(await readFile(ws.abs('dir/photo.png'))).toEqual(Buffer.from([0, 128]));
    expect(await ops.redo('op1', false)).toEqual({ ok: true });
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    await writeFile(ws.abs('dir/sub/new.md'), 'keep');
    expect(await ops.redo('op1', true)).toMatchObject({ ok: false, reason: 'changedSince' });
    expect(await readFile(ws.abs('dir/sub/new.md'), 'utf8')).toBe('keep');
  });

  it.skipIf(process.platform === 'win32')('restores read-only folders with their contents and permissions', async () => {
    const { ops, exists } = await setup({ 'locked/inner/a.md': 'A', 'locked/b.md': 'B' });
    await chmod(ws.abs('locked/inner'), 0o555);
    await chmod(ws.abs('locked'), 0o555);
    try {
      expect(await ops.trash(p('locked'))).toMatchObject({ ok: true });
      expect(await exists('locked')).toBe(false);
      expect(await ops.undo('op1', false)).toEqual({ ok: true });
      expect(await readFile(ws.abs('locked/inner/a.md'), 'utf8')).toBe('A');
      expect(await readFile(ws.abs('locked/b.md'), 'utf8')).toBe('B');
      expect((await stat(ws.abs('locked'))).mode & 0o777).toBe(0o555);
      expect((await stat(ws.abs('locked/inner'))).mode & 0o777).toBe(0o555);
    } finally {
      await chmod(ws.abs('locked/inner'), 0o755).catch(() => {});
      await chmod(ws.abs('locked'), 0o755).catch(() => {});
    }
  });

  it('trims operations and Trash independently when limits shrink', async () => {
    const { ops } = await setup({ a: 'a', b: 'b', c: 'c' });
    await ops.move(p('a'), p('x'));
    await ops.trash(p('b'));
    await ops.move(p('c'), p('y'));
    await ops.setLimits(350, 10000);
    expect(ops.list().map(op => op.id)).toEqual(['op3', 'op2']);
    await ops.setLimits(350, 1);
    expect(ops.list().map(op => op.id)).toEqual(['op3']);
    expect(await ops.undo('op3', false)).toEqual({ ok: true });
  });

  it('bounds deletion snapshots, evicts the oldest delete first and leaves oversized items intact', async () => {
    const { ops, exists } = await setup({ 'a': 'a', 'b': 'b', 'c': 'c'.repeat(1500) }, 1000);
    await ops.trash(p('a'));
    await ops.trash(p('b'));
    expect(ops.list().map((op) => op.touched)).toEqual([['b']]);
    expect(await ops.trash(p('c'))).toMatchObject({ ok: false, reason: 'error', noUndo: true, message: expect.stringContaining('too large') });
    expect(await exists('c')).toBe(true);
    expect(await ops.undo('op2', false)).toEqual({ ok: true });
    expect(await exists('b')).toBe(true);
  });

  it('undoes and redoes a new linked board without replacing another file or deleting later edits', async () => {
    const { ops, exists } = await setup({ 'Source.md': 'Call Bob' });
    const board = p('Tasks.kanban');
    const request = { board, source: p('Source.md'), title: 'Call Bob', anchor: { kind: 'line' as const, line: 1 }, lane: 0, version: null };
    expect(await ops.addTask(request)).toMatchObject({ ok: true, operation: { id: 'op1', kind: 'addTask' } });
    const text = await readFile(ws.abs(board), 'utf8');
    expect(text).toContain('[Source](./Source.md#L1)');
    expect(await ops.addTask(request)).toMatchObject({ ok: false });
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await exists(board)).toBe(false);
    await writeFile(ws.abs(board), 'Another board');
    expect(await ops.redo('op1', true)).toMatchObject({ ok: false, reason: 'changedSince' });
    expect(await readFile(ws.abs(board), 'utf8')).toBe('Another board');
    await rm(ws.abs(board));
    expect(await ops.redo('op1', false)).toEqual({ ok: true });
    expect(await readFile(ws.abs(board), 'utf8')).toBe(text);
    const { mtime, atime } = await stat(ws.abs(board));
    const edited = text.replace('Call Bob', 'Call Sam');
    await writeFile(ws.abs(board), edited);
    await utimes(ws.abs(board), atime, mtime);
    const versions = await history.list(board);
    expect(await ops.undo('op1', true)).toMatchObject({ ok: false, reason: 'changedSince' });
    expect(await readFile(ws.abs(board), 'utf8')).toBe(edited);
    expect(await history.list(board)).toEqual(versions);
  });

  it('moves a file, lists the operation, and undoes it', async () => {
    const { ops, lists, exists } = await setup({ 'a.md': 'A' });
    const moved = await ops.move(p('a.md'), p('notes/b.md'));
    expect(moved).toMatchObject({ ok: true, operation: { id: 'op1', kind: 'move', touched: ['notes/b.md'], undone: false } });
    expect(await exists('notes/b.md')).toBe(true);
    expect(await history.list(p('notes/b.md'))).toHaveLength(1);

    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await exists('a.md')).toBe(true);
    expect(await exists('notes/b.md')).toBe(false);
    expect(await history.list(p('a.md'))).toHaveLength(1);
    expect(lists.at(-1)).toMatchObject([{ id: 'op1', undone: true }]);
    expect(await ops.undo('op1', false)).toEqual({ ok: false, reason: 'alreadyUndone' });
    expect(await ops.undo('nope', false)).toEqual({ ok: false, reason: 'notFound' });
  });

  it('restores a version as a restore write and undoes it back to what was on disk', async () => {
    const { ops } = await setup({ 'a.md': 'original' });
    const [initial] = await history.list(p('a.md'));
    await writeFile(ws.abs('a.md'), 'changed');
    const restored = await ops.restore(p('a.md'), initial!.hash);
    expect(restored).toMatchObject({ ok: true, operation: { kind: 'restore', touched: ['a.md'] } });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('original');
    expect((await history.list(p('a.md'))).map((e) => e.source)).toEqual(['restore', 'external', 'initial']);

    expect(await ops.undo((restored as { operation: OperationSummary }).operation.id, false)).toEqual({ ok: true });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('changed');
  });

  it('refuses to undo over a later change unless forced', async () => {
    const { ops, agent } = await setup({ 'a.md': 'original' });
    const [initial] = await history.list(p('a.md'));
    await writeFile(ws.abs('a.md'), 'changed');
    const restored = await ops.restore(p('a.md'), initial!.hash);
    const id = (restored as { operation: OperationSummary }).operation.id;
    await agent('a.md', 'agent kept working');

    expect(await ops.undo(id, false)).toEqual({ ok: false, reason: 'changedSince', changed: ['a.md'] });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('agent kept working');
    expect(await ops.undo(id, true)).toEqual({ ok: true });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('changed');
    // The agent's version was recorded before the forced undo overwrote it.
    const texts = await Promise.all((await history.list(p('a.md'))).map((e) => history.readBlob(e.hash)));
    expect(texts).toContain('agent kept working');
  });

  it('refuses to undo a move when the moved file changed since', async () => {
    const { ops, agent, exists } = await setup({ 'a.md': 'A' });
    await ops.move(p('a.md'), p('b.md'));
    await agent('b.md', 'edited after the move');
    expect(await ops.undo('op1', false)).toEqual({ ok: false, reason: 'changedSince', changed: ['b.md'] });
    expect(await exists('b.md')).toBe(true);
  });

  it('recreates a deleted file from history, and undo sends it back to the Trash', async () => {
    const { ops, exists } = await setup({ 'notes/a.md': 'keep me' });
    await rm(ws.abs('notes'), { recursive: true });
    await history.recordExternal([{ type: 'delete', path: p('notes') }]);
    const [deleted] = await history.listDeleted();
    expect(deleted).toMatchObject({ path: 'notes/a.md' });

    const restored = await ops.restore(deleted!.path, deleted!.lastHash);
    expect(restored.ok).toBe(true);
    expect(await readFile(ws.abs('notes/a.md'), 'utf8')).toBe('keep me');
    expect(await history.listDeleted()).toEqual([]);

    expect(await ops.undo((restored as { operation: OperationSummary }).operation.id, false)).toEqual({ ok: true });
    expect(await exists('notes/a.md')).toBe(false);
  });

  it('reports a missing version and lists operations newest first', async () => {
    const { ops } = await setup({ 'a.md': 'A', 'b.md': 'B' });
    expect(await ops.restore(p('a.md'), '0'.repeat(64))).toMatchObject({ ok: false, reason: 'notFound' });
    await ops.move(p('a.md'), p('a2.md'));
    await ops.move(p('b.md'), p('b2.md'));
    expect(ops.list().map((o) => o.label)).toEqual(['Rename b.md to b2.md', 'Rename a.md to a2.md']);
  });

  it('redoes an undone move or restore and guards against changes made since undo', async () => {
    const { ops, agent, exists } = await setup({ 'a.md': 'original' });
    const [initial] = await history.list(p('a.md'));

    // Move -> Undo -> Redo -> Undo round-trip
    await ops.move(p('a.md'), p('notes/b.md'));
    expect(await ops.redo('op1', false)).toEqual({ ok: false, reason: 'notUndone' });
    expect(await ops.undo('op1', false)).toEqual({ ok: true });
    expect(await exists('a.md')).toBe(true);
    expect(await ops.redo('op1', false)).toEqual({ ok: true });
    expect(await exists('notes/b.md')).toBe(true);
    expect(ops.list()[0]).toMatchObject({ id: 'op1', undone: false });
    expect(await ops.undo('op1', false)).toEqual({ ok: true });

    // Restore -> Undo -> agent edit -> Redo refuses unless forced
    await writeFile(ws.abs('a.md'), 'changed');
    const restored = await ops.restore(p('a.md'), initial!.hash);
    const restoreId = (restored as { operation: OperationSummary }).operation.id;
    expect(await ops.undo(restoreId, false)).toEqual({ ok: true });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('changed');

    await agent('a.md', 'edited after undo');
    expect(await ops.redo(restoreId, false)).toEqual({ ok: false, reason: 'changedSince', changed: ['a.md'] });
    expect(await ops.redo(restoreId, true)).toEqual({ ok: true });
    expect(await readFile(ws.abs('a.md'), 'utf8')).toBe('original');
  });
});
