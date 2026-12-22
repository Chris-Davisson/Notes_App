import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { Reference } from '../../contracts/reference-index';
import { buildBundle, type BundlerDeps } from '.';

const p = (s: string) => s as WsPath;
const ref = (source: string, target: string, kind: Reference['kind'] = 'mdLink'): Reference => ({ source: p(source), kind, raw: target, range: null, target: p(target), status: 'ok' });

function deps(files: Record<string, string>, links: [string, string][], over: Partial<BundlerDeps> = {}): BundlerDeps {
  return {
    read: async (path) => files[path] ?? null,
    outgoing: async (path) => links.filter(([a]) => a === path).map(([a, b]) => ref(a, b)),
    incoming: async (path) => links.filter(([, b]) => b === path).map(([a, b]) => ref(a, b)),
    files: () => Object.keys(files) as WsPath[],
    workspaceLabel: 'ws',
    caseInsensitive: false,
    maxBytes: 100_000,
    now: () => new Date('2026-12-04T00:00:00Z'),
    ...over,
  };
}

const BOARD = JSON.stringify({
  nodes: [
    { id: 'a', type: 'file', file: 'spec.md', x: 0, y: 0, width: 1, height: 1 },
    { id: 'b', type: 'file', file: 'plan.md', x: 0, y: 0, width: 1, height: 1 },
    { id: 't', type: 'text', text: 'Open question\nWho owns rollout?', x: 0, y: 0, width: 1, height: 1 },
    { id: 'c', type: 'file', file: 'outside.md', x: 0, y: 0, width: 1, height: 1 },
  ],
  edges: [
    { id: 'e1', fromNode: 'a', toNode: 'b', label: 'feeds' },
    { id: 'e2', fromNode: 't', toNode: 'a' },
    { id: 'e3', fromNode: 'b', toNode: 'c' },
    { id: 'e4', fromNode: 'c', toNode: 'c' },
  ],
});

describe('context bundles', () => {
  it('bundles a note with what it links to and what links to it, one step out', async () => {
    const files = { 'a.md': 'A text', 'b.md': 'B text', 'c.md': 'C text', 'far.md': 'Far' };
    const b = await buildBundle({ scope: { kind: 'files', paths: [p('a.md')] }, unsaved: {} }, deps(files, [['a.md', 'b.md'], ['c.md', 'a.md'], ['b.md', 'far.md']]));
    expect(b.files.map((f) => [f.path, f.role])).toEqual([['a.md', 'start'], ['b.md', 'neighbour'], ['c.md', 'neighbour']]);
    expect(b.text).toContain('- `a.md` → `b.md` (link)');
    expect(b.text).toContain('- `c.md` → `a.md` (link)');
    expect(b.text).toContain('<file path="a.md" role="start">\nA text\n</file>');
    expect(b.text).not.toContain('Far');
    expect(b.estimatedTokens).toBe(Math.ceil(b.text.length / 4));
  });

  it('names a board showing the file as a relationship, without bundling its JSON', async () => {
    const files = { 'a.md': 'A text', 'board.canvas': BOARD };
    const d = deps(files, []);
    d.incoming = async () => [ref('board.canvas', 'a.md', 'canvasFile')];
    const b = await buildBundle({ scope: { kind: 'files', paths: [p('a.md')] }, unsaved: {} }, d);
    expect(b.files.map((f) => f.path)).toEqual(['a.md']);
    expect(b.text).toContain('- `board.canvas` → `a.md` (board card)');
    expect(b.text).not.toContain('<file path="board.canvas"');
  });

  it('bundles a board selection: its files, text cards, edges, and one step out along edges', async () => {
    const files = { 'board.canvas': BOARD, 'spec.md': 'Spec', 'plan.md': 'Plan', 'outside.md': 'Outside', 'linked.md': 'Linked' };
    const b = await buildBundle({ scope: { kind: 'board', path: p('board.canvas'), nodeIds: ['a', 'b', 't'] }, unsaved: {} }, deps(files, [['spec.md', 'linked.md']]));
    expect(b.files.map((f) => `${f.role} ${f.path}`)).toEqual(['start spec.md', 'start plan.md', 'neighbour linked.md', 'neighbour outside.md']);
    expect(b.text).toContain('- `spec.md` → `plan.md` (board `board.canvas`: "feeds")');
    expect(b.text).toContain('- card "Open question" → `spec.md` (board `board.canvas`)');
    expect(b.text).toContain('- `plan.md` → `outside.md` (board `board.canvas`)');
    expect(b.text).toContain('<card title="Open question">\nOpen question\nWho owns rollout?\n</card>');
    expect(b.relationships).toBe(4);
  });

  it('bundles a folder\'s text files and reports what is not text', async () => {
    const files = { 'docs/a.md': 'A', 'docs/sub/b.md': 'B', 'other/c.md': 'C' };
    const all = [...Object.keys(files), 'docs/pic.png'];
    const b = await buildBundle({ scope: { kind: 'folder', path: p('docs') }, unsaved: {} }, deps(files, [], { files: () => all as WsPath[] }));
    expect(b.files.map((f) => f.path)).toEqual(['docs/a.md', 'docs/sub/b.md']);
    expect(b.text).toContain('Not text, or not readable: `docs/pic.png`');
  });

  it('keeps starting files whole, cuts neighbours past the cap, and leaves out what cannot fit', async () => {
    const files: Record<string, string> = { 'start.md': 'S'.repeat(3000) };
    const links: [string, string][] = [];
    for (let i = 0; i < 5; i++) {
      files[`n${i}.md`] = `line\n${'x'.repeat(2000)}`;
      links.push(['start.md', `n${i}.md`]);
    }
    const b = await buildBundle({ scope: { kind: 'files', paths: [p('start.md')] }, unsaved: {} }, deps(files, links, { maxBytes: 5500 }));
    expect(b.files[0]).toMatchObject({ path: 'start.md', cut: false, bytes: 3000 });
    expect(b.files.filter((f) => f.role === 'neighbour').map((f) => f.cut)).toEqual([true, true]);
    expect(b.text).toContain('Left out (over the size cap): `n2.md`, `n3.md`, `n4.md`');
    expect(b.text).toContain('[…cut]');
  });

  it('uses unsaved buffer text and says so', async () => {
    const b = await buildBundle({ scope: { kind: 'files', paths: [p('a.md')] }, unsaved: { 'a.md': 'typed' } }, deps({ 'a.md': 'disk' }, []));
    expect(b.text).toContain('<file path="a.md" role="start" unsaved="true">\ntyped\n</file>');
    expect(b.text).toContain('Unsaved edits included: `a.md`');
  });
});

describe('context snapshots and selections', () => {
  const scope = { kind: 'files' as const, paths: [p('a.md')] };

  it('replaces stale outgoing and incoming links with the same drafts used for the file bodies', async () => {
    const files = {
      'a.md': '[old](old.md)', 'old.md': 'sensitive old file', 'new.md': 'new on disk',
      'incoming.md': '[a](a.md)', 'another.kanban': '## Todo', 'next.md': 'two hops',
    };
    const d = deps(files, [['a.md', 'old.md'], ['incoming.md', 'a.md'], ['new.md', 'next.md']]);
    const unsaved = {
      'a.md': '[new](./new.md#heading)\n`[old](old.md)`', 'incoming.md': '',
      'another.kanban': '## Todo\n- [ ] [[a|A]]', 'new.md': 'updated [next](next.md)',
    };
    const b = await buildBundle({ scope, unsaved }, d);
    expect(b.files.map((f) => f.path)).toEqual(['a.md', 'another.kanban', 'new.md']);
    expect(b.files.every((f) => f.unsaved)).toBe(true);
    expect(b.text).toContain('- `a.md` → `new.md` (link)');
    expect(b.text).toContain('- `another.kanban` → `a.md` (link)');
    expect(b.text).not.toContain('incoming.md');
    expect(b.text).not.toContain('sensitive old file');
    expect(b.text).not.toContain('two hops');
    expect(b.relationships).toBe(2);
    // Rebuilding without the draft must leave the original on-disk graph intact.
    expect((await buildBundle({ scope, unsaved: {} }, d)).files.map((f) => f.path)).toEqual(['a.md', 'incoming.md', 'old.md']);
  });

  it('resolves folder-qualified wikilinks, keeping ambiguous ones unresolved even after exclusions', async () => {
    const files = { 'a.md': 'a', 'x/test.md': 'x', 'y/test.md': 'y', 'y/new.md': 'new' };
    const b = await buildBundle({
      scope, unsaved: { 'a.md': '[[test]] [[y/new#Heading|alias]]' }, exclude: [p('x/test.md')],
    }, deps(files, []));
    expect(b.files.map((f) => f.path)).toEqual(['a.md', 'y/new.md']);
  });

  it('does not read excluded originals or neighbours, and preserves literal text mentioning them', async () => {
    const files = { 'a.md': '[See](hidden.md)  \r\n\r\n', 'hidden.md': 'secret material', 'skipped.md': 'not selected' };
    const reads: string[] = [];
    const d = deps(files, [['a.md', 'hidden.md'], ['skipped.md', 'a.md']], {
      caseInsensitive: true,
      read: async (path) => { reads.push(path); return files[path as keyof typeof files]; },
    });
    const b = await buildBundle({
      scope: { kind: 'files', paths: [p('A.md'), p('a.md'), p('skipped.md')] },
      unsaved: { 'SKIPPED.md': '[a](a.md)' }, exclude: [p('HIDDEN.md'), p('skipped.md')],
    }, d);
    expect(reads).toEqual(['a.md']);
    expect(b.relationships).toBe(0);
    expect(b.text).toContain(`\n${files['a.md']}\n</file>`);
    expect(b.text).not.toContain('secret material');
    expect(b.text).not.toContain('skipped.md');
    expect(b.leftOut).toEqual([]);
    expect(b.skipped).toEqual([]);
  });

  it('includes Markdown links from a selected text card only and uses the live board for edges', async () => {
    const board = JSON.parse(BOARD);
    board.nodes[2].text = 'Agenda\n[Rollout](./rollout.md)  \n\n';
    board.nodes.push({ ...board.nodes[2], id: 'extra', text: '[[unrelated]]' });
    const d = deps({
      'notes/work.page': BOARD, 'notes/rollout.md': 'Rollout', 'spec.md': 'SPEC',
      'unrelated.md': 'excluded text', 'plan.md': 'Plan',
    }, []);
    const unsaved = { 'notes/work.page': JSON.stringify(board) };
    const selection = { kind: 'board' as const, path: p('notes/work.page'), nodeIds: ['t'] };
    const b = await buildBundle({ scope: selection, unsaved, exclude: [p('spec.md')] }, d);
    expect(b.files.map((f) => f.path)).toEqual(['notes/rollout.md']);
    expect(b.relationships).toBe(1);
    expect(b.text).toContain('Unsaved edits included: `notes/work.page`');
    expect(b.text).toContain(`\n${board.nodes[2].text}\n</card>`);
    expect(b.text).not.toContain('spec.md');
    expect(b.text).not.toContain('unrelated');
    const only = await buildBundle({ scope: selection, unsaved, includeNeighbours: false }, d);
    expect(only.files).toEqual([]);
    expect(only.relationships).toBe(0);
    expect(only.cards).toBe(1);
  });

  it('uses the current board file nodes and text links as outgoing and incoming relationships', async () => {
    const files = { 'boards/main.canvas': BOARD, 'a.md': 'A', 'spec.md': 'Spec', 'other.md': 'Other' };
    const board = JSON.parse(BOARD);
    board.nodes = [board.nodes[0], { ...board.nodes[2], text: '[A](../a.md)' }];
    board.edges = [];
    const unsaved = { 'boards/main.canvas': JSON.stringify(board) };
    const d = deps(files, [['boards/main.canvas', 'other.md']]);
    const starts = await buildBundle({ scope: { kind: 'files', paths: [p('boards/main.canvas')] }, unsaved }, d);
    expect(starts.files.map((f) => f.path)).toEqual(['boards/main.canvas', 'a.md', 'spec.md']);
    const incoming = await buildBundle({ scope, unsaved }, d);
    expect(incoming.files.map((f) => f.path)).toEqual(['a.md']);
    expect(incoming.text).toContain('`boards/main.canvas` → `a.md` (board card)');
    const old = await buildBundle({ scope: { kind: 'files', paths: [p('other.md')] }, unsaved }, d);
    expect(old.relationships).toBe(0);
  });

  it('omits linked files without querying the index and keeps edges between explicitly selected cards', async () => {
    const never = async () => { throw new Error('should not query links'); };
    const d = deps({ 'board.canvas': BOARD, 'spec.md': 'spec', 'plan.md': 'plan', 'outside.md': 'other' },
      [], { incoming: never, outgoing: never });
    const b = await buildBundle({
      scope: { kind: 'board', path: p('board.canvas'), nodeIds: ['a', 'b'] }, unsaved: {}, includeNeighbours: false,
    }, d);
    expect(b.files.map((f) => f.path)).toEqual(['spec.md', 'plan.md']);
    expect(b.relationships).toBe(1);
    expect(b.text).not.toContain('outside.md');
    expect(b.text).not.toContain('Open question');
    expect(b.text).toContain('feeds');
  });

  it('reports exact UTF-8 bytes for the entire clipboard including Unicode excerpts, labels and delimiters', async () => {
    const d = deps({ 'a.md': 'café\n', '🌎.md': '🌎'.repeat(600) }, [['a.md', '🌎.md']], { maxBytes: 1301 });
    const b = await buildBundle({ scope, unsaved: {} }, d);
    expect(b.bytes).toBe(Buffer.byteLength(b.text, 'utf8'));
    expect(b.bytes).toBeLessThanOrEqual(1301);
    expect(b.overBudget).toBe(false);
    expect(b.files[0]!.bytes).toBe(6);
    expect(b.files[1]!.cut).toBe(true);
    expect(b.text).not.toContain('\uFFFD');
    expect(b.text).toContain('[…cut]');
    expect(Buffer.from(b.text).toString('utf8')).toBe(b.text);
  });

  it('preserves Unicode at the title boundary of a selected card', async () => {
    const board = JSON.parse(BOARD);
    const title = 'x'.repeat(59) + '🌎';
    board.nodes[2].text = `${title} More text`;
    const b = await buildBundle({
      scope: { kind: 'board', path: p('board.canvas'), nodeIds: ['t'] }, unsaved: {}, includeNeighbours: false,
    }, deps({ 'board.canvas': JSON.stringify(board) }, []));
    expect(b.text).toContain(`<card title="${title}">\n${title} More text`);
    expect(Buffer.from(b.text).toString('utf8')).toBe(b.text);
  });

  it('distinguishes omitted, excluded and unreadable files when whole starting files exceed the budget', async () => {
    const d = deps({ 'a.md': 'α'.repeat(100), 'linked.md': 'Large linked file', 'private.md': 'secret' },
      [['a.md', 'linked.md'], ['private.md', 'a.md']], { maxBytes: 80 });
    const b = await buildBundle({
      scope: { kind: 'files', paths: [p('a.md'), p('missing.md')] }, exclude: [p('private.md')], unsaved: {},
    }, d);
    expect(b.files.map((f) => f.path)).toEqual(['a.md']);
    expect(b.skipped).toEqual(['missing.md']);
    expect(b.leftOut).toEqual(['linked.md']);
    expect(b.text).not.toContain('private.md');
    expect(b.overBudget).toBe(true);
    expect(b.text).toContain('α'.repeat(100));
  });
});

it('filters disallowed neighbours, incoming links and board cards before reading or naming them', async () => {
  const data = { 'board.canvas': BOARD, 'spec.md': 'Allowed', 'plan.md': 'Secret', 'outside.md': 'Hidden' };
  const d = deps(data, [['outside.md', 'spec.md'], ['spec.md', 'plan.md']], {
    allowPath: path => path === 'board.canvas' || path === 'spec.md',
    read: async path => {
      if (path !== 'board.canvas' && path !== 'spec.md') throw new Error('Read outside scope');
      return path === 'board.canvas' ? BOARD : 'Allowed';
    },
  });
  const board = await buildBundle({ scope: { kind: 'board', path: p('board.canvas'), nodeIds: ['a', 'b'] }, unsaved: {} }, d);
  expect(board.files.map(f => f.path)).toEqual(['spec.md']);
  expect(board.text).not.toMatch(/plan\.md|outside\.md|Secret|Hidden/);
  expect(board.relationships).toBe(1);
  expect(board.text).toContain('card "Open question" → `spec.md`');
});
