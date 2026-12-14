import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { MutationHooks } from '../../contracts/write-path';
import { createIgnoreMatcher } from '../../shared/ignore';
import { Access } from '../access';
import { createOperationStack } from '../operation-stack';
import { tempWorkspace } from '../test-fixtures';
import { Scanner } from '../workspace-scanner';
import { createWritePath } from '../write-path';
import { boardNeighbours } from './boards';
import { createReferenceIndex, type ReferenceIndexOptions } from '.';

const p = (s: string) => s as WsPath;
const LIMIT = 4096;
const WINDOW = 3000;
const FLOOR = 8;

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
afterEach(() => ws?.dispose());

const NOTES = {
  'notes/a.md': '# A\nSee [b](./b.md), [deep](sub/deep.md#top), ![pic](<../media/my pic.png>), [[c]], [[dup]] and [gone](missing.md).\n\n    [indented](code-not-link.md)\n',
  'notes/b.md': '# B\nBack to [a](a.md) and [root](/top.md).\n',
  'notes/sub/deep.md': 'Deep, see [a](../a.md).\n',
  'notes/c.md': 'C has no links.\n',
  'one/dup.md': 'dup one\n',
  'two/dup.md': 'dup two\n',
  'top.md': 'top [[a]] and [b](notes/b.md)\n',
  'board.canvas': JSON.stringify({ nodes: [
    { id: 'n1', type: 'file', file: 'notes/a.md', x: 0, y: 0, width: 1, height: 1 },
    { id: 'n2', type: 'file', file: 'old/place.md', x: 0, y: 0, width: 1, height: 1 },
  ], edges: [] }, null, '\t'),
  'site/index.html': '<a href="../notes/a.md">a</a><img src="pic.png">',
  'media/my pic.png': new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
};

async function setup(files: Record<string, string | Uint8Array> = NOTES, overrides: Partial<ReferenceIndexOptions> = {}) {
  const caseInsensitive = overrides.caseInsensitive ?? false;
  ws = await tempWorkspace(files);
  const access = await Access.create({ registryFile: join(ws.root, '..', `reg-${Date.now()}-${Math.random()}.json`), caseInsensitive });
  await access.open(ws.root);
  const moved: { from: WsPath; to: WsPath }[][] = [];
  const refs = createReferenceIndex({
    access,
    caseInsensitive,
    textSizeLimitBytes: LIMIT,
    largeFileHashEdgeBytes: 16,
    tombstoneWindowMs: WINDOW,
    tombstoneMinBytes: FLOOR,
    onMovedOutside: (m) => moved.push(m),
    ...overrides,
  });
  const scanner = new Scanner({ root: ws.root, caseInsensitive, ignored: createIgnoreMatcher([]), textSizeLimitBytes: LIMIT });
  scanner.register(refs.consumer);
  const noHooks: MutationHooks = { beforeOverwrite: async () => {}, afterWrite: async () => {}, beforeDelete: async () => {}, afterMove: async () => {} };
  const writePath = createWritePath({
    access,
    hooks: { ...noHooks, ...refs.hooks },
    watcher: { expectSelfChange: () => {} },
    trash: (absolute) => rm(absolute, { recursive: true }),
    textSizeLimitBytes: LIMIT,
    renameRetryCount: 1,
    renameRetryBackoffMs: 1,
    caseInsensitive,
    onMutated: (changes) => refs.applyChanges(changes, 'self'),
  });
  const ops = createOperationStack({ writePath, history: { readBlob: async () => null }, access, references: refs, caseInsensitive });
  await scanner.start();
  await refs.settled();
  const read = async (path: WsPath) => {
    const r = await writePath.readText(path);
    return r.ok ? r.content.text : null;
  };
  const text = (path: string) => readFile(ws.abs(path), 'utf8');
  return { refs, writePath, ops, read, text, moved };
}

describe('reference-index', () => {
  it('maps each target to the links, wikilinks, canvas nodes and HTML links that reference it', async () => {
    const { refs } = await setup();
    const incoming = await refs.incoming(p('notes/a.md'));
    expect(incoming.map((r) => `${r.source}:${r.kind}:${r.raw}`).sort()).toEqual([
      'board.canvas:canvasFile:notes/a.md',
      'notes/b.md:mdLink:a.md',
      'notes/sub/deep.md:mdLink:../a.md',
      'site/index.html:htmlLink:../notes/a.md',
      'top.md:wikiLink:a',
    ]);
    expect((await refs.incoming(p('media/my pic.png'))).map((r) => r.raw)).toEqual(['../media/my pic.png']);
    expect((await refs.incoming(p('top.md'))).map((r) => r.raw)).toEqual(['/top.md']);
    // From a note at the workspace root.
    expect((await refs.incoming(p('notes/b.md'))).map((r) => r.source).sort()).toEqual(['notes/a.md', 'top.md']);
    expect((await refs.incoming(p('notes/c.md'))).map((r) => r.kind)).toEqual(['wikiLink']);
  });

  it('lists a file\'s own links resolved, and the boards and cards that show it (Phase 6 decision 7)', async () => {
    const { refs } = await setup();
    const out = await refs.outgoing(p('notes/a.md'));
    // The fast scanner's results: it can find more than md-bridge (the indented-code link here).
    expect(out.map((r) => [r.raw, r.target, r.status]).sort()).toEqual(
      [
        ['./b.md', 'notes/b.md', 'ok'],
        ['sub/deep.md#top', 'notes/sub/deep.md', 'ok'],
        ['../media/my pic.png', 'media/my pic.png', 'ok'],
        ['c', 'notes/c.md', 'ok'],
        ['dup', null, 'ambiguous'],
        ['missing.md', null, 'broken'],
        ['code-not-link.md', null, 'broken'],
      ].sort(),
    );
    expect(await refs.outgoing(p('notes/c.md'))).toEqual([]);
    expect(await refs.boardsShowing(p('notes/a.md'))).toEqual([{ board: 'board.canvas', nodeIds: ['n1'] }]);
    expect(await refs.boardsShowing(p('notes/b.md'))).toEqual([]);
  });

  it('names the cards at the other end of edges touching a card', () => {
    const board = JSON.stringify({
      nodes: [
        { id: 'a', type: 'file', file: 'notes/a.md', x: 0, y: 0, width: 1, height: 1 },
        { id: 'b', type: 'file', file: 'notes/b.md', x: 0, y: 0, width: 1, height: 1 },
        { id: 't', type: 'text', text: '\n  Idea one  \nmore', x: 0, y: 0, width: 1, height: 1 },
        { id: 'g', type: 'group', x: 0, y: 0, width: 1, height: 1 },
      ],
      edges: [
        { id: 'e1', fromNode: 'a', toNode: 'b', label: 'cites' },
        { id: 'e2', fromNode: 't', toNode: 'a' },
        { id: 'e3', fromNode: 'a', toNode: 'g' },
        { id: 'e4', fromNode: 'b', toNode: 't' },
        { id: 'e5', fromNode: 'a', toNode: 'a' },
      ],
    });
    expect(boardNeighbours(p('b.canvas'), board, ['a'])).toEqual([
      { board: 'b.canvas', edgeId: 'e1', direction: 'out', label: 'cites', other: { kind: 'file', path: 'notes/b.md' } },
      { board: 'b.canvas', edgeId: 'e2', direction: 'in', label: null, other: { kind: 'text', text: 'Idea one' } },
      { board: 'b.canvas', edgeId: 'e3', direction: 'out', label: null, other: { kind: 'other', nodeId: 'g' } },
    ]);
    expect(boardNeighbours(p('b.canvas'), '{not json', ['a'])).toEqual([]);
  });

  it('lists broken and ambiguous references in notes and boards, confirmed by md-bridge, with suggestions by name', async () => {
    const { refs, read } = await setup({ ...NOTES, 'elsewhere/missing.md': 'here\n' });
    const broken = await refs.broken(read);
    expect(broken.map((b) => `${b.source}:${b.raw}:${b.status}:${b.suggestions.join('|')}`)).toEqual([
      'board.canvas:old/place.md:broken:',
      'notes/a.md:dup:ambiguous:one/dup.md|two/dup.md',
      'notes/a.md:missing.md:broken:elsewhere/missing.md',
    ]);
  });

  it('stays current through app writes, outside edits and deletes', async () => {
    const { refs, writePath } = await setup();
    const c = await writePath.readText(p('notes/c.md'));
    if (!c.ok) throw new Error('read');
    await writePath.writeText({ path: p('notes/c.md'), text: 'Now [b](b.md)\n', bom: false, expectedMtimeMs: c.content.mtimeMs });
    await writeFile(ws.abs('top.md'), 'no links now\n');
    refs.applyChanges([{ type: 'update', stat: { path: p('top.md'), kind: 'file', size: 13, mtimeMs: 1 } }], 'external');
    expect((await refs.incoming(p('notes/b.md'))).map((r) => r.source).sort()).toEqual(['notes/a.md', 'notes/c.md']);
    expect((await refs.incoming(p('notes/a.md'))).map((r) => r.source)).not.toContain('top.md');

    await rm(ws.abs('notes/b.md'));
    refs.applyChanges([{ type: 'delete', path: p('notes/b.md') }], 'external');
    expect(await refs.incoming(p('notes/b.md'))).toEqual([]);
  });

  it('plans a rename: rewrites per file, HTML listed only, unsaved and unlocatable links skipped', async () => {
    const { refs, read } = await setup({ ...NOTES, 'notes/escaped.md': 'Odd [a](a\\.md) spelling\n' });
    const plan = await refs.planMove(p('notes/a.md'), p('notes/alpha.md'), [p('top.md')], read);
    expect(plan.rewrites.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'board.canvas', links: 1 },
      { path: 'notes/b.md', links: 1 },
      { path: 'notes/sub/deep.md', links: 1 },
    ]);
    expect(plan.listedOnly).toEqual([{ path: 'site/index.html', links: 1 }]);
    expect(plan.skipped.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'notes/escaped.md', links: 1, reason: 'unlocatable' },
      { path: 'top.md', links: 1, reason: 'unsavedEdits' },
    ]);
  });

  it('moves a folder with every reference rewritten in one operation, and one undo restores every file', async () => {
    const { ops, text } = await setup();
    const before = { b: await text('notes/b.md'), canvas: await text('board.canvas'), top: await text('top.md'), a: await text('notes/a.md') };
    const result = await ops.move(p('notes'), p('archive/notes'), { rewriteReferences: true });
    if (!result.ok) throw new Error(result.reason);
    expect(result.operation.touched[0]).toBe('archive/notes');
    expect(result.operation.label).toMatch(/^Move notes to archive \(\d+ links in \d+ files\)$/);
    // Links inside the moved folder keep pointing at the same files...
    expect(await text('archive/notes/b.md')).toBe('# B\nBack to [a](a.md) and [root](/top.md).\n');
    // ...links from inside to outside and from outside in follow the move.
    expect(await text('archive/notes/a.md')).toContain('![pic](<../../media/my pic.png>)');
    expect(await text('board.canvas')).toBe(before.canvas.replace('"notes/a.md"', '"archive/notes/a.md"'));
    // [[a]] names the file, not its folder; the path link follows.
    expect(await text('top.md')).toBe('top [[a]] and [b](archive/notes/b.md)\n');
    expect(await text('site/index.html')).toContain('href="../notes/a.md"'); // HTML is never rewritten.

    expect(await ops.undo(result.operation.id, false)).toEqual({ ok: true });
    expect(await text('notes/b.md')).toBe(before.b);
    expect(await text('notes/a.md')).toBe(before.a);
    expect(await text('board.canvas')).toBe(before.canvas);
    expect(await text('top.md')).toBe(before.top);
  });

  it('renames with wikilinks following, and a plain move leaves links broken', async () => {
    const { ops, text, refs, read } = await setup();
    await ops.move(p('notes/c.md'), p('notes/see.md'), { rewriteReferences: true });
    expect(await text('notes/a.md')).toContain('[[see]]');
    await ops.move(p('notes/b.md'), p('b.md'), { rewriteReferences: false });
    expect((await refs.broken(read)).map((b) => `${b.source}:${b.raw}`)).toContain('notes/a.md:./b.md');
  });

  it('repairs a broken link as an undoable operation', async () => {
    const { ops, text } = await setup();
    const result = await ops.repairReference(p('notes/a.md'), 'missing.md', p('notes/c.md'));
    if (!result.ok) throw new Error(result.reason);
    expect(result.operation.kind).toBe('referenceRepair');
    expect(await text('notes/a.md')).toContain('[gone](c.md)');
    expect(await ops.undo(result.operation.id, false)).toEqual({ ok: true });
    expect(await text('notes/a.md')).toContain('[gone](missing.md)');
  });

  it('keeps folder references across a case-only folder rename and indexes copied folders', async () => {
    const files: Record<string, string | Uint8Array> = {
      'Notes/a.md': '# A\n',
      'Notes/sub/deep.md': 'See [a](../a.md) and ![pic](../pic.png)\n',
      'Notes/pic.png': new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]),
      'top.md': 'See [a](Notes/a.md) and ![pic](Notes/pic.png)\n',
    };
    // Exceed DRAIN_CHUNK (16) so pending dirty files are still queued when applyChanges runs.
    for (let i = 0; i < 20; i++) files[`Notes/extra-${i}.md`] = `See [a](a.md)\n`;
    const { refs, ops, writePath } = await setup(files, { caseInsensitive: true });
    const rename = await ops.move(p('Notes'), p('notes'), { rewriteReferences: false });
    expect(rename.ok).toBe(true);
    expect((await refs.incoming(p('notes/pic.png'))).map((r) => r.source).sort()).toEqual(['notes/sub/deep.md', 'top.md']);
    expect((await refs.outgoing(p('top.md'))).map((r) => [r.target, r.status])).toEqual([
      ['notes/a.md', 'ok'],
      ['notes/pic.png', 'ok'],
    ]);
    expect((await refs.incoming(p('notes/a.md'))).map((r) => r.source)).toContain('notes/extra-19.md');

    expect((await writePath.copy(p('notes'), p('notes copy'))).ok).toBe(true);
    expect((await refs.outgoing(p('notes copy/sub/deep.md'))).map((r) => r.target)).toEqual(['notes copy/a.md', 'notes copy/pic.png']);
  });
});

describe('moves made outside the app', () => {
  function clock() {
    let t = 1_000;
    const timers: { at: number; run: () => void }[] = [];
    return {
      now: () => t,
      setTimer: (run: () => void, ms: number) => {
        const timer = { at: t + ms, run };
        timers.push(timer);
        return timer;
      },
      clearTimer: (timer: unknown) => void timers.splice(timers.indexOf(timer as never), 1),
      advance(ms: number) {
        t += ms;
        for (const timer of timers.filter((x) => x.at <= t)) {
          timers.splice(timers.indexOf(timer), 1);
          timer.run();
        }
      },
    };
  }

  async function external(refs: ReturnType<typeof createReferenceIndex>, from: string, to: string) {
    const body = await readFile(ws.abs(from));
    await rm(ws.abs(from));
    refs.applyChanges([{ type: 'delete', path: p(from) }], 'external');
    await writeFile(ws.abs(to), body);
    refs.applyChanges([{ type: 'create', stat: { path: p(to), kind: 'file', size: body.length, mtimeMs: 1 } }], 'external');
    await refs.settled();
  }

  it('matches one delete and one create of the same content inside the window, then rewrites its references', async () => {
    const c = clock();
    const { refs, ops, moved, text } = await setup(NOTES, c);
    await external(refs, 'notes/b.md', 'notes/sub/b.md');
    expect(moved).toEqual([]);
    c.advance(WINDOW);
    expect(moved).toEqual([[{ from: 'notes/b.md', to: 'notes/sub/b.md' }]]);

    const op = await ops.externalMoves(moved[0]!);
    expect(op?.kind).toBe('referenceRepair');
    expect(await text('notes/a.md')).toContain('[b](./sub/b.md)');
    // The moved note's own links still point at the same files.
    expect(await text('notes/sub/b.md')).toBe('# B\nBack to [a](../a.md) and [root](/top.md).\n');
    expect(await ops.undo(op!.id, false)).toEqual({ ok: true });
    expect(await text('notes/a.md')).toContain('[b](./b.md)');
  });

  it('ignores files at or under the size floor', async () => {
    const c = clock();
    const { refs, moved } = await setup({ ...NOTES, 'tiny.md': 'x' }, c);
    await external(refs, 'tiny.md', 'tiny2.md');
    c.advance(WINDOW);
    expect(moved).toEqual([]);
  });

  it('treats anything but exactly one delete and one create per content as broken, not a move', async () => {
    const c = clock();
    const { refs, moved } = await setup({ ...NOTES, 'copy.md': 'C has no links.\n' }, c);
    const body = await readFile(ws.abs('notes/c.md'));
    await external(refs, 'notes/c.md', 'notes/c2.md');
    await writeFile(ws.abs('notes/c3.md'), body);
    refs.applyChanges([{ type: 'create', stat: { path: p('notes/c3.md'), kind: 'file', size: body.length, mtimeMs: 1 } }], 'external');
    await refs.settled();
    c.advance(WINDOW);
    expect(moved).toEqual([]);
  });

  it('does not count a create after the window closed', async () => {
    const c = clock();
    const { refs, moved } = await setup(NOTES, c);
    const body = await readFile(ws.abs('notes/c.md'));
    await rm(ws.abs('notes/c.md'));
    refs.applyChanges([{ type: 'delete', path: p('notes/c.md') }], 'external');
    c.advance(WINDOW);
    await writeFile(ws.abs('notes/c2.md'), body);
    refs.applyChanges([{ type: 'create', stat: { path: p('notes/c2.md'), kind: 'file', size: body.length, mtimeMs: 1 } }], 'external');
    await refs.settled();
    c.advance(WINDOW);
    expect(moved).toEqual([]);
  });
});

it('moves one image across notes, boards, pages and HTML and undoes all rewrites together', async () => {
  const board = JSON.stringify({ nodes: [{ id: 'pic', type: 'file', x: 0, y: 0, width: 100, height: 100, file: 'art/a.png', 'x-sticker': false }], edges: [] });
  const html = '<img src="../art/a.png?v=1&amp;x=2"><script>const s = "<img src=../art/a.png>"</script>';
  const original = {
    'art/a.md': '![pic](a.png)',
    'other.md': '![second](art/a.png)',
    'board.canvas': board,
    'board.page': board,
    'site/index.html': html,
  };
  const { refs, ops, read, text } = await setup({ ...original, 'art/a.png': 'image' });
  const from = p('art/a.png');
  const to = p('New folder/a.png');
  const plan = await refs.planMove(from, to, [], read);
  expect(plan.rewrites).toHaveLength(5);
  const result = await ops.move(from, to, { rewriteReferences: true });
  if (!result.ok) throw new Error(result.reason);
  expect(await text('art/a.md')).toBe('![pic](../New%20folder/a.png)');
  expect(await text('other.md')).toBe('![second](New%20folder/a.png)');
  expect(await text('site/index.html')).toBe(html.replace('../art/', '../New%20folder/'));
  for (const file of ['board.canvas', 'board.page']) expect(await text(file)).toBe(board.replace('art/a.png', to));
  expect(await ops.undo(result.operation.id, false)).toEqual({ ok: true });
  for (const [file, contents] of Object.entries(original)) expect(await text(file)).toBe(contents);
});
