import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HistoryEntry } from '../../contracts/history';
import type { WsPath } from '../../contracts/paths';
import { createIgnoreMatcher } from '../../shared/ignore';
import { Access } from '../access';
import { tempWorkspace } from '../test-fixtures';
import { Scanner } from '../workspace-scanner';
import { createWritePath } from '../write-path';
import { createHistory, type History, type HistoryOptions } from '.';

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const IDLE = 120_000;
const INTERVAL = 300_000;
const LIMIT = 1000;
const DAY = 24 * 60 * 60 * 1000;
const p = (s: string) => s as WsPath;
const ignored = createIgnoreMatcher(['node_modules']);

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
let appData: string;
const open: History[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
  await ws?.dispose();
  if (appData) await rm(appData, { recursive: true, force: true });
});

async function setup(files: Record<string, string | Uint8Array>, overrides: Partial<HistoryOptions> = {}) {
  ws = await tempWorkspace(files);
  appData = await mkdtemp(join(tmpdir(), 'notes-history-'));
  const access = await Access.create({ registryFile: join(appData, 'reg.json'), caseInsensitive: false });
  await access.open(ws.root);
  const clock = { now: new Date(2027, 0, 15, 12).getTime() }; // Local noon, so dates do not depend on the time zone.
  const dir = join(appData, 'history', 'ws-1');
  const make = (more: Partial<HistoryOptions> = {}) => {
    const h = createHistory({
      dir,
      access,
      caseInsensitive: false,
      ignored,
      textSizeLimitBytes: LIMIT,
      sessionIdleMs: IDLE,
      sessionIntervalMs: INTERVAL,
      maxBytes: 1_000_000,
      now: () => clock.now,
      ...overrides,
      ...more,
    });
    open.push(h);
    return h;
  };
  /** A scanner pass with history registered, then the baseline. */
  const scan = async (h: History) => {
    const scanner = new Scanner({ root: ws.root, caseInsensitive: false, ignored, textSizeLimitBytes: LIMIT });
    scanner.register(h.consumer);
    await scanner.start();
    await h.ready;
  };
  const history = make();
  const wp = createWritePath({
    access,
    hooks: history.hooks,
    watcher: { expectSelfChange: () => {} },
    trash: (absolute) => rm(absolute, { recursive: true }),
    textSizeLimitBytes: LIMIT,
    renameRetryCount: 1,
    renameRetryBackoffMs: 1,
    caseInsensitive: false,
  });
  const save = async (path: string, text: string) => {
    const read = await wp.readText(p(path));
    const result = await wp.writeText({ path: p(path), text, bom: false, expectedMtimeMs: read.ok ? read.content.mtimeMs : null });
    expect(result.ok).toBe(true);
  };
  /** Another process writes the file, and the watcher reports it. */
  const agent = async (h: History, path: string, text: string | null) => {
    if (text === null) {
      await rm(ws.abs(path), { recursive: true });
      await h.recordExternal([{ type: 'delete', path: p(path) }]);
    } else {
      await writeFile(ws.abs(path), text);
      await h.recordExternal([{ type: 'update', stat: { path: p(path), kind: 'file', size: text.length, mtimeMs: clock.now } }]);
    }
  };
  const versions = async (h: History, path: string) =>
    Promise.all((await h.list(p(path))).map(async (e: HistoryEntry) => `${e.source}:${await h.readBlob(e.hash)}`));
  const blobCount = async () => (await readdir(join(dir, 'blobs'))).length;
  return { history, wp, make, scan, save, agent, versions, blobCount, clock, dir, tick: (ms: number) => (clock.now += ms) };
}

describe('history', () => {
  it('seeds a baseline from the scanner pass without reading any file again, skipping large and binary files', async () => {
    const t = await setup({ 'a.md': 'alpha', 'b.md': 'beta', 'big.md': 'x'.repeat(LIMIT + 1), 'img.png': new Uint8Array([137, 80, 0, 1]) });
    vi.mocked(readFile).mockClear();
    await t.scan(t.history);
    const workspaceReads = vi.mocked(readFile).mock.calls.filter(([file]) => String(file).startsWith(ws.root));
    expect(workspaceReads).toHaveLength(3); // a, b, img: the scanner's one read each; history reads none.
    expect(await t.versions(t.history, 'a.md')).toEqual(['initial:alpha']);
    expect(await t.versions(t.history, 'b.md')).toEqual(['initial:beta']);
    expect(await t.history.list(p('big.md'))).toEqual([]);
    expect(await t.history.list(p('img.png'))).toEqual([]);
  });

  it('reseeds only files whose content no longer matches their newest entry', async () => {
    const t = await setup({ 'a.md': 'alpha', 'b.md': 'beta', 'bom.md': new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]) });
    await t.scan(t.history);
    await t.history.close();
    await writeFile(ws.abs('b.md'), 'beta while the app was closed');
    t.tick(1000);
    const again = t.make();
    await t.scan(again);
    expect(await t.versions(again, 'a.md')).toEqual(['initial:alpha']);
    expect(await t.versions(again, 'bom.md')).toEqual(['initial:hi']);
    expect(await t.versions(again, 'b.md')).toEqual(['initial:beta while the app was closed', 'initial:beta']);
  });

  it('coalesces a typing session: one version per interval, always the latest text, new session after an idle gap', async () => {
    const t = await setup({ 'a.md': 'v0' });
    await t.scan(t.history);
    const GAP = 60_000; // Well inside the idle limit: one session.
    await t.save('a.md', 'v1');
    t.tick(GAP);
    await t.save('a.md', 'v2');
    t.tick(GAP);
    await t.save('a.md', 'v3');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:v3', 'initial:v0']);
    expect(await t.blobCount()).toBe(2); // v1 and v2 were replaced and their blobs removed.
    for (const text of ['v4', 'v5', 'v6']) {
      t.tick(GAP);
      await t.save('a.md', text);
    }
    // v6 lands a full interval after v1 opened the session's version: v5 stays, v6 opens the next.
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:v6', 'app:v5', 'initial:v0']);
    t.tick(IDLE + 1);
    await t.save('a.md', 'v7');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:v7', 'app:v6', 'app:v5', 'initial:v0']);
  });

  it('keeps a link rewrite as its own version between typing sessions', async () => {
    const t = await setup({ 'a.md': 'v0' });
    await t.scan(t.history);
    await t.save('a.md', 'typed');
    const read = await t.wp.readText(p('a.md'));
    if (!read.ok) throw new Error('read');
    await t.wp.writeText({ path: p('a.md'), text: 'typed, link rewritten', bom: false, expectedMtimeMs: read.content.mtimeMs, source: 'rewrite' });
    t.tick(1000);
    await t.save('a.md', 'typed again');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:typed again', 'app:typed, link rewritten', 'app:typed', 'initial:v0']);
  });

  it('never coalesces external changes, and an external change closes the open app version', async () => {
    const t = await setup({ 'a.md': 'v0' });
    await t.scan(t.history);
    await t.save('a.md', 'mine');
    await t.agent(t.history, 'a.md', 'agent 1');
    await t.agent(t.history, 'a.md', 'agent 2');
    await t.agent(t.history, 'a.md', 'agent 2'); // Same content: no new version.
    t.tick(1000);
    await t.save('a.md', 'mine again');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:mine again', 'external:agent 2', 'external:agent 1', 'app:mine', 'initial:v0']);
  });

  it('records disk content it has not seen before the app overwrites it', async () => {
    const t = await setup({ 'a.md': 'v0', 'new.md': 'never scanned' });
    await t.scan(t.history);
    await writeFile(ws.abs('a.md'), 'sneaky'); // No watcher event reached history.
    await t.save('a.md', 'mine');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:mine', 'external:sneaky', 'initial:v0']);
  });

  it('verifies and repairs a missing duplicate blob before acknowledging a recovery copy', async () => {
    const t = await setup({ 'a.md': 'original' });
    const entry = await t.history.recordLocalUnsaved(p('a.md'), 'draft');
    await rm(join(t.dir, 'blobs', entry.hash));
    const same = await t.history.recordLocalUnsaved(p('a.md'), 'draft');
    expect(await t.history.readBlob(same.hash)).toBe('draft');
  });

  it('coalesces local-unsaved snapshots across external writes until the buffer saves or reads', async () => {
    const t = await setup({ 'a.md': 'v0' });
    await t.scan(t.history);
    await t.history.recordLocalUnsaved(p('a.md'), 'typed 1');
    await t.agent(t.history, 'a.md', 'agent 1');
    t.tick(1000);
    await t.history.recordLocalUnsaved(p('a.md'), 'typed 1 2');
    expect(await t.versions(t.history, 'a.md')).toEqual(['local-unsaved:typed 1 2', 'external:agent 1', 'initial:v0']);
    // Accept Disk reads the file: the next snapshot belongs to a new buffer text and must not replace this one.
    t.history.noteRead(p('a.md'));
    await t.history.recordLocalUnsaved(p('a.md'), 'agent 1 plus more');
    // Keep Mine is an app write: it ends the session too.
    await t.save('a.md', 'kept');
    await t.history.recordLocalUnsaved(p('a.md'), 'kept and more');
    expect(await t.versions(t.history, 'a.md')).toEqual([
      'local-unsaved:kept and more',
      'app:kept',
      'local-unsaved:agent 1 plus more',
      'local-unsaved:typed 1 2',
      'external:agent 1',
      'initial:v0',
    ]);
  });

  it('keeps the last version of deleted files, app or external, for Deleted Files', async () => {
    const t = await setup({ 'a.md': 'A', 'dir/b.md': 'B', 'dir/c.md': 'C', 'gone.md': 'G' });
    await t.scan(t.history);
    expect((await t.wp.trash(p('a.md'))).ok).toBe(true);
    expect((await t.wp.trash(p('dir'))).ok).toBe(true);
    await t.agent(t.history, 'gone.md', null);
    const deleted = await t.history.listDeleted();
    expect(deleted.map((d) => d.path).sort()).toEqual(['a.md', 'dir/b.md', 'dir/c.md', 'gone.md']);
    const a = deleted.find((d) => d.path === 'a.md')!;
    expect(await t.history.readBlob(a.lastHash)).toBe('A');
    expect((await t.history.list(p('a.md')))[0]!.source).toBe('delete');

    await writeFile(ws.abs('a.md'), 'back');
    expect((await t.history.listDeleted()).map((d) => d.path)).not.toContain('a.md');
  });

  it('moves a file or folder history with it, and the logs find their paths again after a restart', async () => {
    const t = await setup({ 'a.md': 'A', 'dir/b.md': 'B' });
    await t.scan(t.history);
    expect((await t.wp.move({ from: p('a.md'), to: p('x/y.md') })).ok).toBe(true);
    expect((await t.wp.move({ from: p('dir'), to: p('dir2') })).ok).toBe(true);
    expect(await t.history.list(p('a.md'))).toEqual([]);
    expect(await t.versions(t.history, 'x/y.md')).toEqual(['initial:A']);
    expect(await t.versions(t.history, 'dir2/b.md')).toEqual(['initial:B']);

    await t.history.close();
    const again = t.make();
    await t.scan(again);
    expect(await t.versions(again, 'x/y.md')).toEqual(['initial:A']);
    expect(await t.versions(again, 'dir2/b.md')).toEqual(['initial:B']);
    expect(await again.listDeleted()).toEqual([]);
  });

  it('keeps versions of any age, and on a lower cap evicts oldest first, sparing an on-disk version and its unsaved draft', async () => {
    const t = await setup({ 'a.md': 'v0', 'b.md': 'gone' });
    await t.scan(t.history);
    for (const text of ['v1', 'v2']) {
      t.tick(IDLE + 1);
      await t.save('a.md', text);
    }
    t.tick(500 * DAY);
    await t.save('a.md', 'v3');
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:v3', 'app:v2', 'app:v1', 'initial:v0']);
    await t.agent(t.history, 'b.md', null);
    expect((await t.history.listDeleted()).map((d) => d.path)).toEqual(['b.md']);
    await t.history.recordLocalUnsaved(p('a.md'), 'draft');
    await t.history.setMaxBytes(1);
    expect(await t.versions(t.history, 'a.md')).toEqual(['local-unsaved:draft', 'app:v3']);
    // A deleted file keeps nothing back once the cap needs the room.
    expect(await t.history.listDeleted()).toEqual([]);
    expect(await t.blobCount()).toBe(2);
  });

  it('lets a later save replace an unsaved draft as the version the cap spares', async () => {
    const t = await setup({ 'a.md': 'v0' });
    await t.scan(t.history);
    await t.history.recordLocalUnsaved(p('a.md'), 'draft');
    t.tick(IDLE + 1);
    await t.save('a.md', 'saved');
    await t.history.setMaxBytes(1);
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:saved']);
  });

  it('caps total size by evicting oldest entries, never a file newest, and removes unreferenced blobs', async () => {
    const t = await setup({ 'a.md': 'a-000000', 'b.md': 'b-000000' }, { maxBytes: 30 });
    await t.scan(t.history); // 16 bytes
    for (const text of ['a-111111', 'a-222222', 'a-333333']) {
      t.tick(IDLE + 1);
      await t.save('a.md', text);
    }
    expect(await t.versions(t.history, 'a.md')).toEqual(['app:a-333333', 'app:a-222222']);
    expect(await t.versions(t.history, 'b.md')).toEqual(['initial:b-000000']);
    expect(await t.blobCount()).toBe(3);
  });

  it('opens from the one-file snapshot without reading any log, and reads every log after a crash', async () => {
    const t = await setup({ 'a.md': 'A', 'b.md': 'B' });
    await t.scan(t.history);
    await t.save('a.md', 'A2');
    await t.history.close(); // A clean close writes index.json.
    const logReads = () => vi.mocked(readFile).mock.calls.filter(([file]) => String(file).endsWith('.jsonl')).length;

    vi.mocked(readFile).mockClear();
    const clean = t.make();
    await t.scan(clean);
    expect(logReads()).toBe(0);
    expect(await t.versions(clean, 'a.md')).toEqual(['app:A2', 'initial:A']);
    t.tick(IDLE + 1);
    await t.agent(clean, 'b.md', 'B2'); // Marks the snapshot dirty...
    // ...and the app "crashes": no close, so index.json is stale.

    vi.mocked(readFile).mockClear();
    const afterCrash = t.make();
    await t.scan(afterCrash);
    expect(logReads()).toBe(2);
    expect(await t.versions(afterCrash, 'b.md')).toEqual(['external:B2', 'initial:B']);
  });

  it('keeps changes made before the index loads over the snapshot, moves included', async () => {
    const t = await setup({ 'a.md': 'A', 'b.md': 'B' });
    await t.scan(t.history);
    await t.history.close();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const h = t.make({ loadAfter: gate });
    const wp = createWritePath({
      access: await Access.create({ registryFile: join(appData, 'reg2.json'), caseInsensitive: false }).then(async (a) => (await a.open(ws.root), a)),
      hooks: h.hooks,
      watcher: { expectSelfChange: () => {} },
      trash: (absolute) => rm(absolute, { recursive: true }),
      textSizeLimitBytes: LIMIT,
      renameRetryCount: 1,
      renameRetryBackoffMs: 1,
      caseInsensitive: false,
    });
    expect((await wp.move({ from: p('a.md'), to: p('moved.md') })).ok).toBe(true);
    await h.recordExternal([{ type: 'update', stat: { path: p('b.md'), kind: 'file', size: 2, mtimeMs: 1 } }]);
    await writeFile(ws.abs('b.md'), 'B2');
    await h.recordExternal([{ type: 'update', stat: { path: p('b.md'), kind: 'file', size: 2, mtimeMs: 2 } }]);
    release();
    await t.scan(h);
    expect(await h.list(p('a.md'))).toEqual([]);
    expect(await t.versions(h, 'moved.md')).toEqual(['initial:A']);
    expect(await t.versions(h, 'b.md')).toEqual(['external:B2', 'initial:B']);
    expect(await h.listDeleted()).toEqual([]);
  });
});
