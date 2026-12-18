import * as fs from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { ExpectedSelfChange, FileChange } from '../../contracts/watcher';
import type { MutationHooks } from '../../contracts/write-path';
import { createIgnoreMatcher } from '../../shared/ignore';
import { Access } from '../access';
import { markdownToRichDoc } from '../rich-docs';
import { tempWorkspace } from '../test-fixtures';
import { createWritePath, wholeCharacters, type WriteFs } from '.';

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
afterEach(() => ws?.dispose());
const p = (s: string) => s as WsPath;

async function setup(files: Record<string, string | Uint8Array>, overrides: { fs?: WriteFs; caseInsensitive?: boolean; ignoreGlobs?: string[] } = {}) {
  ws = await tempWorkspace(files);
  const access = await Access.create({ registryFile: `${ws.root}/../reg-${Date.now()}-${Math.random()}.json`, caseInsensitive: !!overrides.caseInsensitive });
  await access.open(ws.root);
  const expected: ExpectedSelfChange[] = [];
  const mutated: FileChange[][] = [];
  const calls: string[] = [];
  const hooks: MutationHooks = {
    beforeOverwrite: async (path) => void calls.push(`beforeOverwrite ${path}`),
    afterWrite: async (path, text, source) => void calls.push(`afterWrite ${path} ${source} ${text.length}`),
    beforeDelete: async (path) => void calls.push(`beforeDelete ${path}`),
    afterMove: async (from, to) => void calls.push(`afterMove ${from} ${to}`),
  };
  const trash = vi.fn(async (absolute: string) => fs.rm(absolute, { recursive: true }));
  const sleeps: number[] = [];
  const wp = createWritePath({
    access,
    watcher: { expectSelfChange: (c) => expected.push(c) },
    hooks,
    trash,
    textSizeLimitBytes: 10,
    renameRetryCount: 3,
    renameRetryBackoffMs: 5,
    caseInsensitive: !!overrides.caseInsensitive,
    ...(overrides.ignoreGlobs ? { ignored: createIgnoreMatcher(overrides.ignoreGlobs) } : {}),
    onMutated: (changes) => mutated.push(changes),
    sleep: async (ms) => void sleeps.push(ms),
    ...(overrides.fs ? { fs: overrides.fs } : {}),
  });
  return { wp, expected, mutated, calls, trash, sleeps };
}

describe('write-path', () => {
  it.each(['docx', 'rtf'] as const)('requires a verified backup before replacing an existing %s document', async (format) => {
    const original = markdownToRichDoc(format, '# Important\n', null);
    const path = p('original.' + format);
    const backup = p('backup.' + format);
    const { wp } = await setup({ [path]: original });
    const { mtimeMs } = await fs.stat(ws.abs(path));
    expect(await wp.readText(path)).toMatchObject({ ok: true, content: { readOnly: 'original' } });
    const write = { path, text: 'Revised\n', bom: false, expectedMtimeMs: mtimeMs };
    expect(await wp.writeText(write)).toMatchObject({ ok: false, message: expect.stringContaining('backup') });
    expect(await wp.backUpDocument(path, backup, mtimeMs - 1)).toMatchObject({ ok: false, reason: 'conflict' });
    expect((await wp.backUpDocument(path, backup, mtimeMs)).ok).toBe(true);
    expect((await fs.readFile(ws.abs(backup))).equals(original)).toBe(true);
    expect(await wp.readText(backup)).toMatchObject({ ok: true, content: { readOnly: 'original' } });
    const first = await wp.writeText(write);
    if (!first.ok) throw new Error('first edit failed');
    expect((await wp.writeText({ ...write, text: 'Again\n', expectedMtimeMs: first.stat.mtimeMs })).ok).toBe(true);
    expect((await fs.readFile(ws.abs(backup))).equals(original)).toBe(true);
    await fs.writeFile(ws.abs(path), original);
    expect(await wp.readText(path)).toMatchObject({ ok: true, content: { readOnly: 'original' } });
    expect((await wp.writeText({ ...write, expectedMtimeMs: (await fs.stat(ws.abs(path))).mtimeMs })).ok).toBe(false);
  });

  it('keeps the original locked when verification of the backup fails', async () => {
    const original = markdownToRichDoc('rtf', 'Keep this\n', null);
    const path = p('note.rtf');
    const { wp } = await setup({ [path]: original }, { fs: { ...fs,
      async link(from, to) {
        await fs.link(from, to);
        await fs.writeFile(to, 'truncated');
      },
    } });
    const { mtimeMs } = await fs.stat(ws.abs(path));
    expect(await wp.backUpDocument(path, p('backup.rtf'), mtimeMs)).toMatchObject({ ok: false, message: expect.stringContaining('verified') });
    expect((await wp.writeText({ path, text: 'changed', expectedMtimeMs: mtimeMs, bom: false })).ok).toBe(false);
    expect((await fs.readFile(ws.abs(path))).equals(original)).toBe(true);
  });

  it('reads text with BOM and EOL recorded, and marks large files read-only', async () => {
    const { wp } = await setup({ 'a.md': new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69, 0x0d, 0x0a]), 'big.md': 'x'.repeat(20), 'b.bin': new Uint8Array([0, 1]) });
    expect(await wp.readText(p('a.md'))).toMatchObject({ ok: true, content: { text: 'hi\r\n', bom: true, eol: 'crlf' } });
    expect(await wp.readText(p('big.md'))).toMatchObject({ ok: true, content: { readOnly: 'tooLarge' } });
    expect(await wp.readText(p('b.bin'))).toEqual({ ok: false, reason: 'binary' });
    expect(await wp.readText(p('none.md'))).toMatchObject({ ok: false, reason: 'notFound' });
  });

  it('reads a preview: the start of a text file, cut at a whole character, BOM stripped', async () => {
    const { wp } = await setup({ 'a.md': new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('héllo')]), 'b.bin': new Uint8Array([0, 1]), 'small.md': 'hi' });
    // BOM (3) + "h" (1) + half of "é" (1): the half character is dropped.
    expect(await wp.readPreview(p('a.md'), 5)).toMatchObject({ ok: true, text: 'h', truncated: true });
    expect(await wp.readPreview(p('a.md'), 100)).toMatchObject({ ok: true, text: 'héllo', truncated: false });
    expect(await wp.readPreview(p('small.md'), 2)).toMatchObject({ ok: true, text: 'hi', truncated: false });
    expect(await wp.readPreview(p('b.bin'), 10)).toEqual({ ok: false, reason: 'binary' });
    expect(await wp.readPreview(p('none.md'), 10)).toMatchObject({ ok: false, reason: 'notFound' });
    const euro = new TextEncoder().encode('a€'); // € is 3 bytes
    expect(wholeCharacters(euro.subarray(0, 2))).toEqual(euro.subarray(0, 1));
    expect(wholeCharacters(euro.subarray(0, 3))).toEqual(euro.subarray(0, 1));
    expect(wholeCharacters(euro)).toEqual(euro);
  });

  it('writes atomically, preserving BOM and CRLF byte for byte, and expects its own change', async () => {
    const { wp, expected, calls } = await setup({ 'a.md': 'old' });
    const read = await wp.readText(p('a.md'));
    if (!read.ok) throw new Error('read failed');
    const result = await wp.writeText({ path: p('a.md'), text: 'new\r\n', bom: true, expectedMtimeMs: read.content.mtimeMs });
    expect(result.ok).toBe(true);
    expect([...(await fs.readFile(ws.abs('a.md')))]).toEqual([0xef, 0xbb, 0xbf, 0x6e, 0x65, 0x77, 0x0d, 0x0a]);
    const s = await fs.lstat(ws.abs('a.md'));
    expect(expected).toEqual([{ type: 'present', path: 'a.md', mtimeMs: s.mtimeMs, size: s.size }]);
    expect(calls).toEqual(['beforeOverwrite a.md', 'afterWrite a.md app 5']);
    expect((await fs.readdir(ws.root)).filter((n) => n.startsWith('.notesapp-tmp-'))).toEqual([]);
  });

  it('keeps the replaced file\'s permission bits', async () => {
    if (process.platform === 'win32') return; // Only the read-only bit exists there.
    const { wp } = await setup({ 'run.sh': 'echo a' });
    await fs.chmod(ws.abs('run.sh'), 0o755);
    const read = await wp.readText(p('run.sh'));
    if (!read.ok) throw new Error('read failed');
    expect((await wp.writeText({ path: p('run.sh'), text: 'echo b', bom: false, expectedMtimeMs: read.content.mtimeMs })).ok).toBe(true);
    expect((await fs.stat(ws.abs('run.sh'))).mode & 0o777).toBe(0o755);
  });

  it('writes a symlinked file through to its target, keeping the link and its target\'s mtime check', async () => {
    const { wp, expected } = await setup({ 'real.md': 'old' });
    try {
      await fs.symlink(ws.abs('real.md'), ws.abs('link.md'));
    } catch {
      return; // File symlinks need privileges on some Windows setups.
    }
    const read = await wp.readText(p('link.md'));
    if (!read.ok) throw new Error('read failed');
    expect(read.content.mtimeMs).toBe((await fs.stat(ws.abs('real.md'))).mtimeMs);
    const written = await wp.writeText({ path: p('link.md'), text: 'new', bom: false, expectedMtimeMs: read.content.mtimeMs });
    if (!written.ok) throw new Error('write failed');
    expect((await fs.lstat(ws.abs('link.md'))).isSymbolicLink()).toBe(true);
    expect(await fs.readFile(ws.abs('real.md'), 'utf8')).toBe('new');
    expect(expected).toEqual([]);
    // An outside edit to the target is a conflict for the link's buffer.
    await new Promise((r) => setTimeout(r, 20));
    await fs.writeFile(ws.abs('real.md'), 'agent');
    expect(await wp.writeText({ path: p('link.md'), text: 'mine', bom: false, expectedMtimeMs: written.stat.mtimeMs })).toMatchObject({ ok: false, reason: 'conflict' });
    expect(await fs.readFile(ws.abs('real.md'), 'utf8')).toBe('agent');
  });

  it('detects different bytes with an identical timestamp before a save begins', async () => {
    const { wp } = await setup({ 'a.md': 'one' });
    await fs.utimes(ws.abs('a.md'), 1000, 1000);
    const r = await wp.readText(p('a.md'));
    if (!r.ok) throw new Error('read failed');
    await fs.writeFile(ws.abs('a.md'), 'two');
    await fs.utimes(ws.abs('a.md'), 1000, 1000);
    const req = { path: p('a.md'), text: 'mine', bom: false, expectedMtimeMs: r.content.mtimeMs, expectedHash: r.content.contentHash! };
    expect(await wp.writeText(req)).toMatchObject({ ok: false, reason: 'conflict' });
    expect(await fs.readFile(ws.abs('a.md'), 'utf8')).toBe('two');
  });

  it('holds the write on an mtime mismatch', async () => {
    const { wp, calls } = await setup({ 'a.md': 'old' });
    const result = await wp.writeText({ path: p('a.md'), text: 'x', bom: false, expectedMtimeMs: 1 });
    expect(result).toMatchObject({ ok: false, reason: 'conflict', disk: { path: 'a.md' } });
    expect(await fs.readFile(ws.abs('a.md'), 'utf8')).toBe('old');
    expect(calls).toEqual([]);
    expect(await wp.writeText({ path: p('a.md'), text: 'x', bom: false, expectedMtimeMs: null })).toMatchObject({ reason: 'conflict' });
    expect(await wp.writeText({ path: p('gone.md'), text: 'x', bom: false, expectedMtimeMs: 5 })).toMatchObject({ reason: 'conflict', disk: null });
  });

  it('keeps a replacement made by another editor during staging, even at the same mtime and size', async () => {
    const { wp, calls, expected } = await setup({ 'a.md': 'old' }, { fs: { ...fs,
      async writeFile(...args) {
        await fs.writeFile(...args);
        await fs.writeFile(ws.abs('theirs'), 'new');
        await fs.utimes(ws.abs('theirs'), 1000, 1000);
        await fs.rename(ws.abs('theirs'), ws.abs('a.md'));
      },
    } });
    await fs.utimes(ws.abs('a.md'), 1000, 1000);
    const result = await wp.writeText({ path: p('a.md'), text: 'mine', bom: false, expectedMtimeMs: 1000000 });
    expect(result).toMatchObject({ ok: false, reason: 'conflict', disk: { size: 3 } });
    expect(await fs.readFile(ws.abs('a.md'), 'utf8')).toBe('new');
    expect(await fs.readdir(ws.root)).toEqual(['a.md']);
    expect(calls).toEqual(['beforeOverwrite a.md']);
    expect(expected).toEqual([]);
  });

  it('does not resurrect a file deleted while waiting to retry a busy save', async () => {
    const { wp, sleeps } = await setup({ 'a.md': 'old' }, { fs: { ...fs,
      async rename(_from, to) {
        await fs.unlink(to);
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      },
    } });
    const { mtimeMs } = await fs.stat(ws.abs('a.md'));
    expect(await wp.writeText({ path: p('a.md'), text: 'mine', bom: false, expectedMtimeMs: mtimeMs }))
      .toEqual({ ok: false, reason: 'conflict', disk: null });
    expect(sleeps).toEqual([5]);
    expect(await fs.readdir(ws.root)).toEqual([]);
  });

  it.each(['EEXIST', 'ENOTSUP'])('publishes a new file exclusively when another creator wins (%s)', async (code) => {
    const { wp } = await setup({}, { fs: { ...fs,
      async link(_from, to) {
        await fs.writeFile(to, 'theirs');
        throw Object.assign(new Error('link failed'), { code });
      },
    } });
    expect(await wp.createFile(p('a.md'), 'mine')).toMatchObject({ ok: false, reason: 'exists' });
    expect(await wp.writeText({ path: p('b.md'), text: 'mine', bom: false, expectedMtimeMs: null }))
      .toMatchObject({ ok: false, reason: 'conflict', disk: { path: 'b.md' } });
    expect(await fs.readFile(ws.abs('a.md'), 'utf8')).toBe('theirs');
    expect(await fs.readFile(ws.abs('b.md'), 'utf8')).toBe('theirs');
    expect((await fs.readdir(ws.root)).sort()).toEqual(['a.md', 'b.md']);
  });

  it('cleans partial staging files on a failed write', async () => {
    const { wp } = await setup({}, { fs: { ...fs,
      async writeFile(path) {
        await fs.writeFile(path, 'partial');
        throw new Error('disk full');
      },
    } });
    expect(await wp.createFile(p('a.md'), 'mine')).toMatchObject({ ok: false, message: 'disk full' });
    expect(await fs.readdir(ws.root)).toEqual([]);
  });

  it('retries the rename on EPERM/EBUSY with doubling backoff, then gives up', async () => {
    let failures = 2;
    const flaky: WriteFs = { ...fs, rename: async (a, b) => (failures-- > 0 ? Promise.reject(Object.assign(new Error('busy'), { code: failures % 2 ? 'EPERM' : 'EBUSY' })) : fs.rename(a, b)) };
    const { wp, sleeps } = await setup({ 'a.md': 'old' }, { fs: flaky });
    const read = await wp.readText(p('a.md'));
    if (!read.ok) throw new Error('read failed');
    expect((await wp.writeText({ path: p('a.md'), text: 'new', bom: false, expectedMtimeMs: read.content.mtimeMs })).ok).toBe(true);
    expect(sleeps).toEqual([5, 10]);
    failures = 99;
    const again = await wp.readText(p('a.md'));
    if (!again.ok) throw new Error('read failed');
    expect(await wp.writeText({ path: p('a.md'), text: 'z', bom: false, expectedMtimeMs: again.content.mtimeMs })).toMatchObject({ ok: false, reason: 'error' });
    expect(await fs.readFile(ws.abs('a.md'), 'utf8')).toBe('new');
  });

  it('creates, copies, moves and trashes through hooks and expectations', async () => {
    const { wp, calls, trash, expected } = await setup({ 'a.md': 'a', 'dir/x.md': 'x' });
    expect(await wp.createFile(p('n/new.md'), 'hello')).toMatchObject({ ok: true, stat: { path: 'n/new.md', size: 5 } });
    expect(await wp.createFile(p('a.md'), '')).toEqual({ ok: false, reason: 'exists' });
    expect(await wp.createFolder(p('folder'))).toMatchObject({ ok: true, stat: { kind: 'dir' } });
    expect(await wp.copy(p('a.md'), p('a copy.md'))).toMatchObject({ ok: true });
    expect(await wp.copy(p('dir'), p('dir copy'))).toMatchObject({ ok: true, stat: { kind: 'dir' } });
    expect(await fs.readFile(ws.abs('dir copy/x.md'), 'utf8')).toBe('x');
    expect(await wp.move({ from: p('a.md'), to: p('dir/a.md') })).toMatchObject({ ok: true, stat: { path: 'dir/a.md' } });
    expect(await wp.move({ from: p('dir/a.md'), to: p('dir/x.md') })).toEqual({ ok: false, reason: 'exists' });
    expect(await wp.trash(p('dir/x.md'))).toMatchObject({ ok: true });
    expect(trash).toHaveBeenCalledWith(ws.abs('dir/x.md'));
    expect(calls).toEqual(['afterWrite n/new.md app 5', 'afterMove a.md dir/a.md', 'beforeDelete dir/x.md']);
    expect(expected.map((e) => `${e.type} ${e.path}`)).toContain('absent dir/x.md');
  });

  it('renames case-only through a temp name', async () => {
    const renames: string[] = [];
    const spy: WriteFs = { ...fs, rename: async (a, b) => (renames.push(`${basename(String(a))}→${basename(String(b))}`), fs.rename(a, b)) };
    const { wp } = await setup({ 'notes.md': 'n' }, { fs: spy, caseInsensitive: true });
    expect(await wp.move({ from: p('notes.md'), to: p('Notes.md') })).toMatchObject({ ok: true });
    expect(renames).toHaveLength(2);
    expect(renames[0]).toMatch(/^notes\.md→\.notesapp-tmp-/);
    expect(renames[1]).toMatch(/→Notes\.md$/);
    expect(await fs.readdir(ws.root)).toContain('Notes.md');
  });

  it('reports created parents and folder descendants on createFile, copy, move, and case-only folder rename', async () => {
    const { wp, mutated, expected } = await setup(
      { 'Dir/a.md': 'a', 'Dir/sub/b.md': 'b', 'Dir/node_modules/skip.js': 'x' },
      { caseInsensitive: true, ignoreGlobs: ['node_modules'] },
    );
    const describeChanges = (changes: FileChange[]) =>
      changes.map((c) => (c.type === 'delete' ? `delete ${c.path}` : `${c.type} ${c.stat.kind}:${c.stat.path}`)).sort();

    expect((await wp.createFile(p('nested/deep/new.md'), 'hi')).ok).toBe(true);
    expect(describeChanges(mutated.at(-1)!)).toEqual([
      'create dir:nested',
      'create dir:nested/deep',
      'create file:nested/deep/new.md',
    ]);

    expect((await wp.copy(p('Dir'), p('Dir copy'))).ok).toBe(true);
    expect(describeChanges(mutated.at(-1)!)).toEqual([
      'create dir:Dir copy',
      'create dir:Dir copy/sub',
      'create file:Dir copy/a.md',
      'create file:Dir copy/sub/b.md',
    ]);
    expect(expected.map((e) => `${e.type} ${e.path}`)).toContain('present Dir copy/sub/b.md');

    expect((await wp.move({ from: p('Dir'), to: p('dir') })).ok).toBe(true);
    expect(describeChanges(mutated.at(-1)!)).toEqual([
      'create dir:dir',
      'create dir:dir/sub',
      'create file:dir/a.md',
      'create file:dir/sub/b.md',
    ]);

    expect((await wp.move({ from: p('dir'), to: p('archive/dir') })).ok).toBe(true);
    expect(describeChanges(mutated.at(-1)!)).toEqual([
      'create dir:archive',
      'create dir:archive/dir',
      'create dir:archive/dir/sub',
      'create file:archive/dir/a.md',
      'create file:archive/dir/sub/b.md',
      'delete dir',
    ]);
  });

  it('refuses paths outside the workspace', async () => {
    const { wp } = await setup({});
    try {
      // A junction needs no privileges on Windows; elsewhere the type is ignored.
      await fs.symlink(`${ws.root}/..`, ws.abs('up'), 'junction');
    } catch {
      return; // Symlinks need privileges on some setups.
    }
    await fs.writeFile(`${ws.root}/../outside-${process.pid}.md`, 'x');
    expect(await wp.readText(p(`up/outside-${process.pid}.md`))).toMatchObject({ ok: false, reason: 'denied' });
    await fs.rm(`${ws.root}/../outside-${process.pid}.md`);
  });
  it('removes what a failed trash restore made, so a retry works', async () => {
    let failOnce = true;
    const flaky: WriteFs = {
      ...fs,
      writeFile: async (file, data, opts) => {
        if (failOnce && basename(dirname(String(file))) === 'sub') {
          failOnce = false;
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return fs.writeFile(file, data, opts);
      },
    };
    const { wp } = await setup({ 'dir/a.md': 'A', 'dir/sub/b.md': 'B' }, { fs: flaky });
    const trashed = await wp.trashForUndo('dir' as WsPath, 1_000_000);
    if (!trashed.ok) throw new Error('trash failed');
    expect(await wp.restoreTrash(trashed.snapshot)).toMatchObject({ ok: false, reason: 'error' });
    await expect(fs.lstat(ws.abs('dir'))).rejects.toThrow();
    const retry = await wp.restoreTrash(trashed.snapshot);
    expect(retry.ok).toBe(true);
    expect(await fs.readFile(ws.abs('dir/sub/b.md'), 'utf8')).toBe('B');
  });
});
