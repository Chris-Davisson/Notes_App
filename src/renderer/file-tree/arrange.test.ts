import { describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import { childOrder, followMove, reorder } from './arrange';
import { TreeModel } from './model';

const P = (p: string) => p as WsPath;
const stats: FileStat[] = [
  { path: P('b.md'), kind: 'file', size: 1, mtimeMs: 300, birthtimeMs: 100 },
  { path: P('a.md'), kind: 'file', size: 1, mtimeMs: 100, birthtimeMs: 300 },
  { path: P('c.md'), kind: 'file', size: 1, mtimeMs: 200 },
  { path: P('Zed'), kind: 'dir', size: 0, mtimeMs: 50 },
];
const byPath = new Map(stats.map((s) => [s.path, s]));
const sorted = (sort: Parameters<typeof childOrder>[0], manual?: string[]) =>
  stats.map((s) => s.path).sort(childOrder(sort, (p) => byPath.get(p), manual, true));

describe('tree order', () => {
  it('sorts by name, newest modified, or newest created (falling back to modified), folders first', () => {
    expect(sorted('name')).toEqual(['Zed', 'a.md', 'b.md', 'c.md']);
    expect(sorted('modified')).toEqual(['Zed', 'b.md', 'c.md', 'a.md']);
    expect(sorted('created')).toEqual(['Zed', 'a.md', 'c.md', 'b.md']);
  });

  it('puts dragged items in their order, folders included, and anything else after them', () => {
    expect(sorted('manual', ['C.MD', 'zed'])).toEqual(['c.md', 'Zed', 'a.md', 'b.md']);
  });

  it('drops moving names before or after an anchor', () => {
    expect(reorder(['a', 'b', 'c', 'd'], ['d'], 'b', 'before', false)).toEqual(['a', 'd', 'b', 'c']);
    expect(reorder(['a', 'b', 'c', 'd'], ['a', 'b'], 'c', 'after', false)).toEqual(['c', 'a', 'b', 'd']);
    expect(reorder(['a', 'b'], ['new'], 'missing', 'before', false)).toEqual(['a', 'b', 'new']);
  });

  it('follows renames in place, moves out of a folder, and whole folders moving', () => {
    const order = { '': ['x.md', 'Notes'], notes: ['b.md', 'a.md'], 'notes/deep': ['k.md'] };
    const renamed = followMove(order, [P('x.md')], P('x.md'), P('y.md'), true);
    expect(renamed.order['']).toEqual(['y.md', 'Notes']);
    expect(renamed.pins).toEqual(['y.md']);
    const moved = followMove(order, [P('Notes/deep/k.md')], P('Notes'), P('Archive/Notes'), true);
    expect(moved.order['archive/notes']).toEqual(['b.md', 'a.md']);
    expect(moved.order['archive/notes/deep']).toEqual(['k.md']);
    expect(moved.order['']).toEqual(['x.md']);
    expect(moved.pins).toEqual(['Archive/Notes/deep/k.md']);
  });

  it('treats inherited object names as ordinary folder names', () => {
    const model = new TreeModel(false);
    model.setEntries(stats.map((s) => ({ ...s, path: P('constructor/' + s.path) })));
    model.setArrangement('manual', {});
    expect(model.childrenOf(model.key(P('constructor')))).toContain('constructor/a.md');
    expect(followMove({}, [], P('constructor/a.md'), P('a.md'), false).order).toEqual({});
  });

  it('re-sorts a folder when a file changes under a date order', () => {
    const model = new TreeModel(true);
    model.setEntries(stats);
    model.setArrangement('modified', {});
    expect(model.rows().map((r) => r.path)).toEqual(['Zed', 'b.md', 'c.md', 'a.md']);
    model.apply([{ type: 'update', stat: { ...byPath.get(P('a.md'))!, mtimeMs: 999 } }]);
    expect(model.rows().map((r) => r.path)).toEqual(['Zed', 'a.md', 'b.md', 'c.md']);
  });
});
