import { describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import { TreeModel } from './model';
import {
  EMPTY_SELECTION,
  findRowByPrefix,
  parentRowPath,
  reconcileSelection,
  selectAllRows,
  selectRangeTo,
  selectSingle,
  stepSelection,
  toggleItemSelection,
  topLevelPaths,
} from './selection';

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

  it('expands and collapses entire folder subtrees recursively', () => {
    const m = new TreeModel(false);
    m.setEntries([dir('docs'), dir('docs/api'), dir('docs/api/v2'), file('docs/api/v2/spec.md'), dir('other'), file('other/a.md')]);
    m.setSubtreeExpanded('docs' as WsPath, true);
    expect(names(m)).toEqual(['docs', '  api', '    v2', '      spec.md', 'other']);
    m.setSubtreeExpanded('docs' as WsPath, false);
    expect(names(m)).toEqual(['docs', 'other']);
  });
});

describe('file-tree multi-selection and keyboard navigation', () => {
  const buildSampleRows = () => {
    const m = new TreeModel(true);
    m.setEntries([dir('alpha'), file('alpha/one.md'), file('alpha/two.md'), dir('beta'), file('gamma.md'), file('zeta.md')]);
    m.toggle('alpha' as WsPath);
    return m.rows();
  };

  it('supports Shift range selection, Cmd/Ctrl toggle selection, and Select All', () => {
    const rows = buildSampleRows();
    // Plain focus on alpha/one.md, then Shift-select down to gamma.md
    let sel = selectSingle('alpha/one.md' as WsPath);
    sel = selectRangeTo(rows, sel, 'gamma.md' as WsPath);
    expect([...sel.selected]).toEqual(['alpha/one.md', 'alpha/two.md', 'beta', 'gamma.md']);
    expect(sel.focused).toBe('gamma.md');
    expect(sel.anchor).toBe('alpha/one.md');

    // Cmd/Ctrl toggle off beta and toggle on zeta.md
    sel = toggleItemSelection(sel, 'beta' as WsPath);
    expect(sel.selected.has('beta' as WsPath)).toBe(false);
    sel = toggleItemSelection(sel, 'zeta.md' as WsPath);
    expect(sel.selected.has('zeta.md' as WsPath)).toBe(true);

    // Select all
    const all = selectAllRows(rows, sel.focused);
    expect(all.selected.size).toBe(rows.length);
  });

  it('steps focus and extends/shrinks contiguous Shift+Arrow ranges', () => {
    const rows = buildSampleRows();
    let sel = stepSelection(rows, EMPTY_SELECTION, 1, false);
    expect(sel.focused).toBe('alpha/one.md');
    expect([...sel.selected]).toEqual(['alpha/one.md']);

    // Shift+ArrowDown twice
    sel = stepSelection(rows, sel, 2, true);
    sel = stepSelection(rows, sel, 3, true);
    expect([...sel.selected]).toEqual(['alpha/one.md', 'alpha/two.md', 'beta']);

    // Shift+ArrowUp shrinks back
    sel = stepSelection(rows, sel, 2, true);
    expect([...sel.selected]).toEqual(['alpha/one.md', 'alpha/two.md']);
  });

  it('deduplicates nested selections for batch trash/move/copy and reconciles after deletes', () => {
    const rows = buildSampleRows();
    const picked: WsPath[] = ['alpha' as WsPath, 'alpha/one.md' as WsPath, 'alpha/two.md' as WsPath, 'gamma.md' as WsPath];
    expect(topLevelPaths(picked, rows, true)).toEqual(['alpha', 'gamma.md']);

    // After deleting gamma.md, focus falls onto the surviving neighbour at its index (zeta.md)
    const before = selectSingle('gamma.md' as WsPath);
    const afterRows = rows.filter((r) => r.path !== 'gamma.md');
    const reconciled = reconcileSelection(afterRows, before, rows);
    expect(reconciled.focused).toBe('zeta.md');
    expect([...reconciled.selected]).toEqual(['zeta.md']);
  });

  it('resolves parent folder paths and wraps type-ahead prefix search', () => {
    const rows = buildSampleRows();
    expect(parentRowPath('alpha/one.md' as WsPath)).toBe('alpha');
    expect(parentRowPath('gamma.md' as WsPath)).toBeNull();

    expect(findRowByPrefix(rows, 'ga', 0)).toBe(4);
    expect(findRowByPrefix(rows, 'al', 3)).toBe(0);
  });
});
