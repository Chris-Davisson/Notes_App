import { mkdir, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { SyncAction } from '../../contracts/sync';
import { type DamagedFile, onDamaged } from '../app-data';
import { tempWorkspace } from '../test-fixtures';
import { cloneSource, createSync } from '.';
import { checkedPath, cloudWriter, diskFolder, hash, marker } from './folder';
import { reconcile } from './reconcile';

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
const handles: ReturnType<typeof createSync>[] = [];
const trash = (path: string) => unlink(path);
const note = (path: string) => readFile(ws.abs(path), 'utf8');
const edit = (path: string, content: string) => writeFile(ws.abs(path), content);

function open(name: string) {
  const root = ws.abs(name);
  const handle = createSync({
    root, file: ws.abs(`profile/sync/${name}.json`), writer: cloudWriter(root, trash),
    trash, copy() {}, changed() {},
  });
  handles.push(handle);
  return handle;
}

async function success(handle: ReturnType<typeof open>, action: SyncAction = { kind: 'now' }, path?: string) {
  const result = await handle.action(action, path);
  expect(result.error).toBeUndefined();
  return result;
}

beforeEach(async () => {
  ws = await tempWorkspace({
    'A/Plan.md': 'original', 'A/Assets/pic.png': new Uint8Array([0, 3, 255, 0]),
    'A/.env': 'private', 'A/node_modules/file': 'ignored', 'B/Local.page': 'local',
  });
  await mkdir(ws.abs('Cloud'));
  await mkdir(ws.abs('A/Empty'));
});
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close();
  await ws.dispose();
});

it('creates a plain cloud copy, joins from a second computer, resumes and reconciles offline edits both ways', async () => {
  const a = open('A'), b = open('B');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  expect((await readdir(ws.abs('Cloud/A'))).sort()).toEqual([marker, 'Assets', 'Empty', 'Plan.md']);
  await success(b, { kind: 'joinCloud' }, ws.abs('Cloud/A'));
  expect(await readFile(ws.abs('B/Assets/pic.png'))).toEqual(Buffer.from([0, 3, 255, 0]));
  expect(await readdir(ws.abs('B/Empty'))).toEqual([]);
  await success(a);
  expect(await note('A/Local.page')).toBe('local');
  await a.close();
  await edit('A/Plan.md', 'offline edit');
  await rename(ws.abs('B/Assets'), ws.abs('B/Renamed'));
  await unlink(ws.abs('B/Local.page'));
  await success(b);
  const reopened = open('A');
  expect((await reopened.restore()).error).toBeUndefined();
  expect(await note('Cloud/A/Plan.md')).toBe('original');
  expect(await note('A/Local.page')).toBe('local');
  await success(reopened);
  expect(await readdir(ws.abs('A'))).not.toContain('Assets');
  expect(await readdir(ws.abs('A'))).not.toContain('Local.page');
  expect(await readdir(ws.abs('A/Renamed'))).toContain('pic.png');
  await success(b);
  expect(await note('B/Plan.md')).toBe('offline edit');
  expect((await success(b, { kind: 'disconnect' })).mode).toBe('off');
  expect(await readdir(ws.abs('B'))).not.toContain(marker);
  expect(await note('B/Plan.md')).toBe('offline edit');
  expect(await note('Cloud/A/Plan.md')).toBe('offline edit');
});

it('keeps simultaneous edits, including edits made against a delete', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  await edit('A/Plan.md', 'local');
  await edit('Cloud/A/Plan.md', 'remote');
  const result = await success(a);
  expect(result.changes?.conflicts).toEqual(['Plan.md']);
  const copy = (await readdir(ws.abs('A'))).find(name => name.startsWith('Plan (conflict '));
  expect(await note('A/' + copy)).toBe('local');
  expect(await note('Cloud/A/' + copy)).toBe('local');
  expect(await note('A/Plan.md')).toBe('remote');
  await unlink(ws.abs('Cloud/A/Plan.md'));
  await edit('A/Plan.md', 'new');
  await success(a);
  expect(await note('Cloud/A/Plan.md')).toBe('new');
  await unlink(ws.abs('A/Plan.md'));
  await edit('Cloud/A/Plan.md', 'newer');
  await success(a);
  expect(await note('A/Plan.md')).toBe('newer');
  expect((await readdir(ws.abs('A'))).filter(name => name.includes('conflict'))).toHaveLength(1);
});

it('does not infer deletion from an unavailable cloud root, wrong marker or a missing local marker', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  await rename(ws.abs('Cloud/A'), ws.abs('Cloud/Elsewhere'));
  await mkdir(ws.abs('Cloud/A'));
  expect((await a.action({ kind: 'now' })).error).toMatch(/unavailable/);
  await edit('Cloud/A/' + marker, JSON.stringify({ version: 1, kind: 'cloud', id: 'wrong' }));
  expect((await a.action({ kind: 'now' })).error).toMatch(/changed/);
  expect(await note('A/Plan.md')).toBe('original');
  await unlink(ws.abs('A/' + marker));
  expect((await a.action({ kind: 'now' })).error).toMatch(/marker/);
  await success(a, { kind: 'disconnect' });
});

it('refuses nested folders, unrelated join targets and existing destinations', async () => {
  const a = open('A');
  expect((await a.action({ kind: 'createCloud' }, ws.abs('A/Empty'))).error).toMatch(/separate/);
  expect((await a.action({ kind: 'joinCloud' }, ws.abs('B'))).error).toMatch(/unavailable/);
  await mkdir(ws.abs('Cloud/A'));
  expect((await a.action({ kind: 'createCloud' }, ws.abs('Cloud'))).error).toMatch(/already exists/);
  expect(await readdir(ws.abs('A'))).not.toContain(marker);
});

it('checks both source bytes and the destination again before applying a transfer', async () => {
  const folder = (name: string) => diskFolder(ws.abs(name), cloudWriter(ws.abs(name), trash), async () => {});
  const here = folder('A'), there = folder('B');
  const path = checkedPath('Plan.md');
  const old = hash(Buffer.from('original'));
  await edit('B/Plan.md', 'remote');
  const race = { ...there, async read(file: WsPath, expected: string) {
    if (file === path) await edit('A/Plan.md', 'newer');
    return there.read(file, expected);
  } };
  await expect(reconcile(here, race, new Map([[path, old]]))).rejects.toThrow(/Could not sync/);
  expect(await note('A/Plan.md')).toBe('newer');
  await expect(here.read(path, old)).rejects.toThrow(/changed/);
  await expect(here.apply(path, old, null)).rejects.toThrow(/Could not sync/);
  expect(await note('A/Plan.md')).toBe('newer');
});

it('denies traversal, hidden, ignored and nonportable paths and never follows a directory link', async () => {
  for (const path of ['../Plan.md', 'a/../b', '.env', 'abc/.git/x', 'dist/app.js', '', '/etc/passwd', 'a\\b', 'LPT1.txt', 'a:stream']) {
    expect(() => checkedPath(path)).toThrow();
  }
  await symlink(ws.abs('B'), ws.abs('A/Link'), 'junction');
  const folder = diskFolder(ws.abs('A'), cloudWriter(ws.abs('A'), trash), async () => {});
  const path = checkedPath('Link/Local.page');
  expect((await folder.list()).has(path)).toBe(false);
  await expect(folder.read(path, hash(Buffer.from('local')))).rejects.toThrow(/link/);
  await expect(folder.apply(path, hash(Buffer.from('local')), null)).rejects.toThrow(/link/);
  expect(await note('B/Local.page')).toBe('local');
});

it('never removes a nonempty directory if it contains excluded files', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  await edit('A/Empty/.private', 'preserve me');
  await rm(join(ws.root, 'Cloud/A/Empty'), { recursive: true });
  expect((await a.action({ kind: 'now' })).error).toMatch(/Empty/);
  expect(await note('A/Empty/.private')).toBe('preserve me');
});

it('does not propagate the loss of a path replaced by a symbolic link as a deletion', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  await rename(ws.abs('A/Assets'), ws.abs('A/.Archive'));
  await symlink(ws.abs('B'), ws.abs('A/Assets'), 'junction');
  expect((await a.action({ kind: 'now' })).error).toMatch(/link/);
  expect(await readdir(ws.abs('Cloud/A/Assets'))).toEqual(['pic.png']);
});

it('restores parents when an empty subfolder was created against a folder deletion', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  await mkdir(ws.abs('A/Empty/Child'));
  await rm(ws.abs('Cloud/A/Empty'), { recursive: true });
  await success(a);
  expect(await readdir(ws.abs('Cloud/A/Empty'))).toEqual(['Child']);
});

it('clones into a new named subfolder without uploading anything from its parent or reusing a destination', async () => {
  const a = open('A');
  await success(a, { kind: 'createCloud' }, ws.abs('Cloud'));
  const source = await cloneSource({ folder: ws.abs('Cloud/A') });
  const cloned = await source.download(ws.abs('B'), ws.abs('profile'));
  expect(cloned.root).toBe(ws.abs('B/A'));
  expect(await note('B/Local.page')).toBe('local');
  expect(await note('B/A/Plan.md')).toBe('original');
  expect(await readdir(ws.abs('Cloud/A'))).not.toContain('Local.page');
  await expect(source.download(ws.abs('B'), ws.abs('profile'))).rejects.toThrow(/already exists/);
  const b = createSync({
    root: cloned.root, cloned, file: ws.abs('profile/sync/clone.json'), writer: cloudWriter(cloned.root, trash),
    trash, copy() {}, changed() {},
  });
  handles.push(b);
  expect((await b.restore()).mode).toBe('cloud');
  await edit('B/A/Plan.md', 'later');
  expect(await note('Cloud/A/Plan.md')).toBe('original');
  await success(b);
  expect(await note('Cloud/A/Plan.md')).toBe('later');
  expect((await success(b)).changes).toEqual({ pushed: 0, pulled: 0, conflicts: [] });
});

it('retains the common revision for skipped edits and deletions until the opposite transfer', async () => {
  const folder = (name: string) => diskFolder(ws.abs(name), cloudWriter(ws.abs(name), trash), async () => {});
  const here = folder('A'), there = folder('B');
  const { baseline } = await reconcile(here, there, new Map());
  await edit('B/Plan.md', 'new shared plan');
  await unlink(ws.abs('A/Local.page'));
  await edit('A/New.md', 'only here');
  const pulled = await reconcile(here, there, baseline, 'pull');
  expect(pulled).toMatchObject({ pushed: 0, pulled: 1, conflicts: [] });
  expect(await note('A/Plan.md')).toBe('new shared plan');
  expect(await note('B/Local.page')).toBe('local');
  expect(await readdir(ws.abs('B'))).not.toContain('New.md');
  await rm(ws.abs('B/Assets'), { recursive: true });
  const pushed = await reconcile(here, there, pulled.baseline, 'push');
  expect(pushed).toMatchObject({ pushed: 2, pulled: 0, conflicts: [] });
  expect(await note('B/New.md')).toBe('only here');
  expect(await readdir(ws.abs('B'))).not.toContain('Local.page');
  expect(await readdir(ws.abs('A/Assets'))).toContain('pic.png');
  expect(await reconcile(here, there, pushed.baseline, 'pull')).toMatchObject({ pushed: 0, pulled: 2 });
  expect(await readdir(ws.abs('A'))).not.toContain('Assets');
});

it('skips conflicting edits and edit/delete races in either direction without writing conflict copies', async () => {
  const folder = (name: string) => diskFolder(ws.abs(name), cloudWriter(ws.abs(name), trash), async () => {});
  const here = folder('A'), there = folder('B');
  const { baseline } = await reconcile(here, there, new Map());
  await edit('A/Plan.md', 'local');
  await edit('B/Plan.md', 'shared');
  await unlink(ws.abs('B/Local.page'));
  await edit('A/Local.page', 'updated');
  const pulled = await reconcile(here, there, baseline, 'pull');
  const pushed = await reconcile(here, there, pulled.baseline, 'push');
  for (const result of [pulled, pushed]) {
    expect(result).toEqual({ pushed: 0, pulled: 0, conflicts: ['Local.page', 'Plan.md'], baseline });
  }
  expect(await note('A/Plan.md')).toBe('local');
  expect(await note('B/Plan.md')).toBe('shared');
  expect(await note('A/Local.page')).toBe('updated');
  expect(await readdir(ws.abs('B'))).not.toContain('Local.page');
  for (const root of ['A', 'B']) expect((await readdir(ws.abs(root))).some(name => name.includes('conflict'))).toBe(false);
  expect((await reconcile(here, there, pushed.baseline)).conflicts).toEqual(['Local.page', 'Plan.md']);
  expect(await note('B/Local.page')).toBe('updated');
});

it('keeps a destination-only child against a folder deletion and can send it on the next push', async () => {
  const folder = (name: string) => diskFolder(ws.abs(name), cloudWriter(ws.abs(name), trash), async () => {});
  const here = folder('A'), there = folder('B');
  const { baseline } = await reconcile(here, there, new Map());
  await edit('A/Assets/new.md', 'new');
  await rm(ws.abs('B/Assets'), { recursive: true });
  const pulled = await reconcile(here, there, baseline, 'pull');
  expect(await readdir(ws.abs('A/Assets'))).toEqual(['new.md']);
  expect(await readdir(ws.abs('B'))).not.toContain('Assets');
  await reconcile(here, there, pulled.baseline, 'push');
  expect(await note('B/Assets/new.md')).toBe('new');
});

it('treats a readable profile missing the fields its mode needs as damaged', async () => {
  const seen: DamagedFile[] = [];
  const off = onDamaged((entry) => seen.push(entry));
  try {
    const profileFile = ws.abs('profile/sync/A.json');
    await mkdir(ws.abs('profile/sync'), { recursive: true });
    await writeFile(profileFile, JSON.stringify({ connection: { mode: 'pair' } }));
    const status = await open('A').restore();
    expect(status.mode).toBe('off');
    expect(status.error).toBeUndefined();
    const backups = (await readdir(ws.abs('profile/sync'))).filter((name) => name.startsWith('A.json.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(seen.filter((e) => e.file === profileFile)).toHaveLength(1);
  } finally {
    off();
  }
});

it('moves a corrupt sync profile aside, reports it, and leaves sync off on restore', async () => {
  const seen: DamagedFile[] = [];
  const off = onDamaged((entry) => seen.push(entry));
  try {
    const profileFile = ws.abs('profile/sync/A.json');
    await mkdir(ws.abs('profile/sync'), { recursive: true });
    await writeFile(profileFile, '{ broken sync state');
    const a = open('A');
    const status = await a.restore();
    expect(status.mode).toBe('off');
    expect(status.error).toBeUndefined();
    const backups = (await readdir(ws.abs('profile/sync'))).filter((name) => name.startsWith('A.json.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(seen.filter((e) => e.file === profileFile)).toEqual([{ file: profileFile, backup: join(ws.abs('profile/sync'), backups[0]!) }]);
  } finally {
    off();
  }
});
