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
