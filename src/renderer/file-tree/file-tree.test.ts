import { describe, expect, it } from 'vitest';
import type { NotesApi } from '../../contracts/ipc';
import type { FileStat, WsPath } from '../../contracts/paths';
import { createFileTree } from '.';
import { TreeModel } from './model';
import {
  EMPTY_SELECTION,
  findRowByPrefix,
  moveSelection,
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
    m.move('old' as WsPath, 'new' as WsPath);
    expect(m.files()).toEqual(['new/sub/x.md']);
    expect(m.get('old' as WsPath)).toBeUndefined();
    expect(names(m)).toEqual(['new', '  sub', '    x.md']);
  });

  it('updates a case-only rename and keeps similarly named sibling paths intact', () => {
    const m = new TreeModel(true);
    m.setEntries([dir('A'), file('A/x.page'), file('A/xy.page'), dir('AB'), file('AB/x.page')]);
    m.toggle('A' as WsPath);
    m.move('A/x.page' as WsPath, 'A/X.page' as WsPath);
    m.move('A' as WsPath, 'a' as WsPath);
    expect(names(m)).toEqual(['a', '  X.page', '  xy.page', 'AB']);
    expect(m.get('AB/x.page' as WsPath)?.path).toBe('AB/x.page');
  });

  it('makes a confirmed rename visible to tabs immediately and rejects late pre-move snapshots', async () => {
    const before = file('Untitled.page');
    const after = file('Meeting.page');
    const requests: ((entries: FileStat[]) => void)[] = [];
    const api = {
      invoke(channel: string) {
        if (channel === 'scanner:getEntries') return new Promise<FileStat[]>((resolve) => requests.push(resolve));
        if (channel === 'ops:move') return Promise.resolve({ ok: true, operation: { touched: [after.path] } });
        return Promise.resolve();
      },
    } as Pick<NotesApi, 'invoke' | 'on'>;
    const observed: WsPath[][] = [];
    let selection = selectSingle(before.path);
    const tree = createFileTree({
      workspaceId: 'workspace', api, caseInsensitive: false,
      afterMove: () => observed.push(tree.files()),
    });
    const unsubscribe = tree.onMove((from, to) => { selection = moveSelection(selection, from, to, false); });
    const load = tree.load();
    requests.shift()!([before]);
    await load;
    const stale = tree.refresh();
    const rename = tree.run({ type: 'rename', path: before.path, newName: after.path });
    await Promise.resolve();
    expect(observed).toEqual([[after.path]]);
    expect(selection.focused).toBe(after.path);
    requests.shift()!([before]);
    await stale;
    expect(tree.has(after.path)).toBe(true);
    requests.shift()!([after]);
    expect(await rename).toBe(true);
    const undo = tree.followMove(after.path, before.path);
    expect(selection.focused).toBe(before.path);
    const redo = tree.followMove(before.path, after.path);
    requests.pop()!([after]);
    await redo;
    requests.pop()!([before]);
    await undo;
    expect(tree.files()).toEqual([after.path]);
    expect(selection.focused).toBe(after.path);
    unsubscribe();
    expect(observed).toEqual([[after.path], [before.path], [after.path]]);
  });

  it('protects unsaved buffers, reports failed trash operations and refreshes after successful ones', async () => {
    const folder = dir('notes');
    const note = file('notes/example.md');
    const touched = [folder.path, note.path];
    let allowed = false;
    let deleted = false;
    const calls: WsPath[] = [];
    const refreshed: WsPath[][] = [];
    const api = {
      async invoke(channel: string, path: WsPath) {
        if (channel === 'scanner:getEntries') return deleted ? [] : [folder, note];
        if (channel !== 'ops:trash') return;
        calls.push(path);
        if (calls.length === 1) return { ok: false, reason: 'error', message: 'Could not back up file.' };
        deleted = true;
        return { ok: true, operation: { touched } };
      },
    } as Pick<NotesApi, 'invoke' | 'on'>;
    const tree = createFileTree({
      workspaceId: 'workspace', api, caseInsensitive: false,
      beforeTrash: async (path) => path === folder.path && allowed,
      afterTrash: (paths) => refreshed.push(paths),
    });
    await tree.load();
    const trash = () => tree.run({ type: 'trash', path: folder.path });
    expect(await trash()).toBe(false);
    expect(calls).toHaveLength(0);
    allowed = true;
    await expect(trash()).rejects.toThrow('Could not back up file.');
    expect(refreshed).toEqual([]);
    expect(tree.files()).toEqual([note.path]);
    expect(await trash()).toBe(true);
    expect(calls).toEqual([folder.path, folder.path]);
    expect(refreshed).toEqual([touched]);
    expect(tree.files()).toEqual([]);
  });

  it('asks before deleting without Undo an item Undo cannot copy, and deletes it only on yes', async () => {
    const big = dir('big');
    let deleted = false;
    const calls: string[] = [];
    const asked: string[] = [];
    let answer = false;
    const api = {
      async invoke(channel: string, path: WsPath) {
        if (channel === 'scanner:getEntries') return deleted ? [] : [big];
        if (channel.endsWith(':trash')) calls.push(`${channel} ${path}`);
        if (channel === 'ops:trash') return { ok: false, reason: 'error', message: 'This item is too large for Undo.', noUndo: true };
        if (channel === 'fs:trash') {
          deleted = true;
          return { ok: true, stat: big };
        }
      },
    } as Pick<NotesApi, 'invoke' | 'on'>;
    const tree = createFileTree({
      workspaceId: 'workspace', api, caseInsensitive: false,
      confirmTrashWithoutUndo: async (path, reason) => (asked.push(`${path}: ${reason}`), answer),
    });
    await tree.load();
    expect(await tree.run({ type: 'trash', path: big.path })).toBe(false);
    expect(calls).toEqual(['ops:trash big']);
    expect(asked).toEqual(['big: This item is too large for Undo.']);
    answer = true;
    expect(await tree.run({ type: 'trash', path: big.path })).toBe(true);
    expect(calls).toEqual(['ops:trash big', 'ops:trash big', 'fs:trash big']);
    expect(tree.files()).toEqual([]);
  });

  it('keeps the moved file and reports a listing failure without cancelling the rename', async () => {
    const before = file('Untitled.page');
    const after = file('Meeting.page');
    let listed = false;
    const api = {
      async invoke(channel: string) {
        if (channel === 'ops:move') return { ok: true, operation: { touched: [after.path] } };
        if (channel !== 'scanner:getEntries') return;
        if (listed) throw new Error('Listing failed');
        listed = true;
        return [before];
      },
    } as Pick<NotesApi, 'invoke' | 'on'>;
    const failed: WsPath[] = [];
    const tree = createFileTree({ workspaceId: 'w', api, caseInsensitive: false, onMoveRefreshError: (to) => failed.push(to) });
    await tree.load();
    expect(await tree.run({ type: 'rename', path: before.path, newName: after.path })).toBe(true);
    expect(failed).toEqual([after.path]);
    expect(tree.files()).toEqual([after.path]);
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

  it('follows a folder rename and focuses the target folder for a move into a collapsed branch', () => {
    const rows = buildSampleRows();
    const selected = selectRangeTo(rows, selectSingle('alpha/one.md' as WsPath), 'alpha/two.md' as WsPath);
    const renamed = moveSelection(selected, 'ALPHA' as WsPath, 'Archive' as WsPath, true);
    expect(renamed.anchor).toBe('Archive/one.md');
    expect(renamed.focused).toBe('Archive/two.md');
    expect([...renamed.selected]).toEqual(['Archive/one.md', 'Archive/two.md']);

    const moved = moveSelection(selected, 'alpha' as WsPath, 'beta/alpha' as WsPath, false);
    const remaining = rows.filter((r) => !r.path.startsWith('alpha'));
    expect(reconcileSelection(remaining, moved, rows)).toEqual(selectSingle('beta' as WsPath));
  });

  it('resolves parent folder paths and wraps type-ahead prefix search', () => {
    const rows = buildSampleRows();
    expect(parentRowPath('alpha/one.md' as WsPath)).toBe('alpha');
    expect(parentRowPath('gamma.md' as WsPath)).toBeNull();

    expect(findRowByPrefix(rows, 'ga', 0)).toBe(4);
    expect(findRowByPrefix(rows, 'al', 3)).toBe(0);
  });
});
