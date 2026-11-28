import { describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import { TreeModel } from './model';

const file = (path: string): FileStat => ({ path: path as WsPath, kind: 'file', size: 1, mtimeMs: 1 });
const dir = (path: string): FileStat => ({ path: path as WsPath, kind: 'dir', size: 0, mtimeMs: 1 });
const names = (m: TreeModel) => m.rows().map((r) => `${'  '.repeat(r.depth)}${r.name}`);

describe('file-tree model', () => {
  it('shows only the top level by default, folders first in natural order', () => {
    const m = new TreeModel(false);
    m.setEntries([file('b.md'), file('note10.md'), file('note2.md'), dir('zeta'), dir('Alpha'), file('zeta/x.md')]);
    expect(names(m)).toEqual(['Alpha', 'zeta', 'b.md', 'note2.md', 'note10.md']);
  });

  it('expands, restores expansion by key, and reveals ancestors', () => {
    const m = new TreeModel(true);
    m.setEntries([dir('A'), dir('A/B'), file('A/B/c.md'), file('top.md')]);
    m.toggle('A' as WsPath);
    expect(names(m)).toEqual(['A', '  B', 'top.md']);
    const saved = m.expandedPaths();
    const fresh = new TreeModel(true);
    fresh.setEntries([dir('A'), dir('A/B'), file('A/B/c.md'), file('top.md')]);
    fresh.setExpanded(saved);
    fresh.reveal('a/b/c.md' as WsPath);
    expect(names(fresh)).toEqual(['A', '  B', '    c.md', 'top.md']);
  });

  it('applies watcher changes incrementally', () => {
    const m = new TreeModel(false);
    m.setEntries([dir('n'), file('n/a.md')]);
    m.toggle('n' as WsPath);
    m.apply([{ type: 'create', stat: file('n/b.md') }, { type: 'delete', path: 'n/a.md' as WsPath }, { type: 'create', stat: file('c.md') }]);
    expect(names(m)).toEqual(['n', '  b.md', 'c.md']);
    m.apply([{ type: 'delete', path: 'n' as WsPath }]);
    expect(names(m)).toEqual(['c.md']);
  });

  it('keeps expansion through a folder rename', () => {
    const m = new TreeModel(false);
    m.setEntries([dir('old'), dir('old/sub'), file('old/sub/x.md')]);
    m.toggle('old' as WsPath);
    m.toggle('old/sub' as WsPath);
    m.moveExpanded('old' as WsPath, 'new' as WsPath);
    m.setEntries([dir('new'), dir('new/sub'), file('new/sub/x.md')]);
    expect(names(m)).toEqual(['new', '  sub', '    x.md']);
  });

  it('flattens a 10,000-file tree quickly and only for expanded folders', () => {
    const stats: FileStat[] = [];
    for (let d = 0; d < 100; d++) {
      stats.push(dir(`d${d}`));
      for (let f = 0; f < 100; f++) stats.push(file(`d${d}/f${f}.md`));
    }
    const m = new TreeModel(false);
    const t = performance.now();
    m.setEntries(stats);
    m.toggle('d5' as WsPath);
    expect(m.rows()).toHaveLength(200);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
