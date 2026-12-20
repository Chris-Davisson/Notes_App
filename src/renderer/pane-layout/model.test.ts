import { describe, expect, it } from 'vitest';
import type { Layout, LayoutCommand, PaneNode, SplitNode, TabContent } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import { applyLayout, dropEdge, emptyLayout, filePaths, findPane, panesOf, restoreLayout } from './model';

const ids = () => {
  let n = 0;
  return () => `id${++n}`;
};
const file = (path: string, view: 'rich' | 'code' | 'board' = 'rich'): TabContent => ({ type: 'file', path: path as WsPath, view });
const run = (layout: Layout, newId: () => string, ...commands: LayoutCommand[]) => commands.reduce((l, c) => applyLayout(l, c, newId), layout);
const titles = (pane: PaneNode | undefined) => pane?.tabs.map((t) => (t.content.type === 'file' ? t.content.path : t.content.type));

describe('pane-layout model', () => {
  it('opens files as tabs in the active pane and focuses a tab that already shows the file', () => {
    const newId = ids();
    let l = emptyLayout(newId);
    l = run(l, newId, { type: 'open', content: file('a.md') }, { type: 'open', content: file('b.md') });
    const pane = findPane(l, l.activePane)!;
    expect(titles(pane)).toEqual(['a.md', 'b.md']);
    l = run(l, newId, { type: 'open', content: file('a.md') });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'b.md']);
    expect(findPane(l, l.activePane)!.active).toBe(pane.tabs[0]!.id);
    // The same file in another view is another tab, opened after the active one.
    l = run(l, newId, { type: 'open', content: file('a.md', 'code') });
    expect(findPane(l, l.activePane)!.tabs.map((t) => (t.content as { view: string }).view)).toEqual(['rich', 'code', 'rich']);
    l = run(l, newId, { type: 'open', content: { type: 'settings' } }, { type: 'open', content: { type: 'settings' } });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'a.md', 'settings', 'b.md']);
    l = run(l, newId, { type: 'open', content: { type: 'search' } }, { type: 'open', content: { type: 'search' } });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'a.md', 'settings', 'search', 'b.md']);
    expect(restoreLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
  });

  it('splits right and down, nesting only across directions, and focuses the new pane with a copy of the tab', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') });
    const first = l.activePane;
    l = run(l, newId, { type: 'split', pane: first, edge: 'right' });
    expect(l.root.type).toBe('split');
    const row = l.root as SplitNode;
    expect(row.direction).toBe('row');
    expect(row.sizes).toEqual([0.5, 0.5]);
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md']);
    expect(findPane(l, l.activePane)!.tabs[0]!.id).not.toBe(findPane(l, first)!.tabs[0]!.id);
    const withContent = run(l, newId, { type: 'split', pane: first, edge: 'right', content: file('z.md') });
    expect(titles(findPane(withContent, withContent.activePane))).toEqual(['z.md']);
    // Another right split of the same pane joins the row.
    l = run(l, newId, { type: 'split', pane: first, edge: 'left' });
    expect((l.root as SplitNode).children).toHaveLength(3);
    expect((l.root as SplitNode).sizes).toEqual([0.25, 0.25, 0.5]);
    // A down split nests a column.
    l = run(l, newId, { type: 'split', pane: first, edge: 'bottom' });
    const nested = (l.root as SplitNode).children[1] as SplitNode;
    expect(nested.direction).toBe('column');
    expect(panesOf(l.root)).toHaveLength(4);
  });

  it('moves tabs between panes, closing the pane it emptied', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') }, { type: 'open', content: file('b.md') });
    const left = l.activePane;
    l = run(l, newId, { type: 'split', pane: left, edge: 'right', tab: findPane(l, left)!.tabs[1]!.id });
    const right = l.activePane;
    expect(titles(findPane(l, left))).toEqual(['a.md']);
    expect(titles(findPane(l, right))).toEqual(['b.md']);
    l = run(l, newId, { type: 'move', tab: findPane(l, left)!.tabs[0]!.id, toPane: right, index: 0 });
    expect(l.root.type).toBe('pane');
    expect(titles(findPane(l, right))).toEqual(['a.md', 'b.md']);
    expect(l.activePane).toBe(right);
    // Dragging a pane's only tab to its own edge does nothing.
    const one = run(emptyLayout(newId), newId, { type: 'open', content: file('c.md') });
    const solo = findPane(one, one.activePane)!;
    expect(run(one, newId, { type: 'split', pane: solo.id, edge: 'left', tab: solo.tabs[0]!.id })).toBe(one);
  });

  it('closes tabs, collapsing empty panes and splits but keeping one pane', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') }, { type: 'split', pane: 'id1', edge: 'right' });
    const right = findPane(l, l.activePane)!;
    l = run(l, newId, { type: 'close', pane: right.id, tab: right.tabs[0]!.id });
    expect(l.root.type).toBe('pane');
    expect(l.activePane).toBe('id1');
    const only = findPane(l, l.activePane)!;
    l = run(l, newId, { type: 'close', pane: only.id, tab: only.tabs[0]!.id });
    expect(l.root).toMatchObject({ type: 'pane', tabs: [], active: null });
  });

  it('follows moved files and closes deleted ones, folders included', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('notes/a.md') }, { type: 'open', content: { type: 'history', path: 'notes/b.md' as WsPath } }, { type: 'open', content: file('x.md') });
    l = run(l, newId, { type: 'retarget', from: 'notes' as WsPath, to: 'archive/notes' as WsPath });
    expect(filePaths(l)).toEqual(['archive/notes/a.md', 'x.md']);
    expect(titles(findPane(l, l.activePane))).toEqual(['archive/notes/a.md', 'history', 'x.md']);
    l = run(l, newId, { type: 'closePaths', paths: ['archive' as WsPath] });
    expect(titles(findPane(l, l.activePane))).toEqual(['x.md']);
  });

  it('resizes, switches view, toggles Zen, and leaves an unchanged layout as the same object', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.canvas', 'board') }, { type: 'split', pane: 'id1', edge: 'right' });
    const split = l.root as SplitNode;
    l = run(l, newId, { type: 'resize', split: split.id, sizes: [3, 1] });
    expect((l.root as SplitNode).sizes).toEqual([0.75, 0.25]);
    const pane = findPane(l, l.activePane)!;
    l = run(l, newId, { type: 'setView', pane: pane.id, tab: pane.tabs[0]!.id, view: 'code' });
    expect(findPane(l, pane.id)!.tabs[0]!.content).toEqual(file('a.canvas', 'code'));
    expect(run(l, newId, { type: 'toggleZen' }).zen).toBe(true);
    expect(run(l, newId, { type: 'focus', pane: l.activePane })).toBe(l);
    expect(run(l, newId, { type: 'retarget', from: 'zzz' as WsPath, to: 'y' as WsPath })).toBe(l);
  });

  it('restores a saved session, repairing what it can', () => {
    const newId = ids();
    const l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') }, { type: 'split', pane: 'id1', edge: 'bottom' }, { type: 'toggleZen' });
    expect(restoreLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(restoreLayout(null)).toBeNull();
    expect(restoreLayout({ root: { type: 'nope' } })).toBeNull();
    const broken = {
      activePane: 'gone',
      root: { type: 'split', id: 's', direction: 'row', sizes: [1, 1, 'x'], children: [{ type: 'pane', id: 'p', tabs: [{ id: 't', content: { type: 'file', path: 'a.md', view: 'weird' } }, { id: 'u', content: { type: 'settings' } }], active: 't' }, { type: 'bad' }, { type: 'pane', id: 'q', tabs: [] }] },
    };
    const fixed = restoreLayout(broken)!;
    expect(fixed.root).toEqual({ type: 'pane', id: 'p', tabs: [{ id: 'u', content: { type: 'settings' } }], active: 'u' });
    expect(fixed.activePane).toBe('p');
  });

  it('repairs a restored tab whose view its file no longer offers, keeping the tab', () => {
    const newId = ids();
    const l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.txt') }, { type: 'open', content: file('b.md') });
    const fixed = restoreLayout(JSON.parse(JSON.stringify(l)), (path, view) => (path.endsWith('.txt') && view === 'rich' ? 'markdown' : view))!;
    expect(panesOf(fixed.root)[0]!.tabs.map((t) => (t.content as { view: string }).view)).toEqual(['markdown', 'rich']);
    expect(panesOf(fixed.root)[0]!.tabs.map((t) => t.id)).toEqual(panesOf(l.root)[0]!.tabs.map((t) => t.id));
  });

  it('maps a drop position to the edge it splits', () => {
    expect(dropEdge(0.1, 0.5, 0.25)).toBe('left');
    expect(dropEdge(0.5, 0.9, 0.25)).toBe('bottom');
    expect(dropEdge(0.5, 0.5, 0.25)).toBeNull();
  });

  it('keeps one tab per terminal, gives a split copy its own terminal, and restores terminal tabs', () => {
    const newId = ids();
    let l = emptyLayout(newId);
    l = run(l, newId, { type: 'open', content: { type: 'terminal', id: 't1' } }, { type: 'open', content: { type: 'terminal', id: 't2' } }, { type: 'open', content: { type: 'terminal', id: 't1' } });
    const pane = findPane(l, l.activePane)!;
    expect(pane.tabs.map((t) => t.content)).toEqual([{ type: 'terminal', id: 't1' }, { type: 'terminal', id: 't2' }]);
    l = run(l, newId, { type: 'split', pane: pane.id, edge: 'right' });
    const copy = findPane(l, l.activePane)!.tabs[0]!.content;
    expect(copy.type).toBe('terminal');
    expect(copy.type === 'terminal' && ['t1', 't2'].includes(copy.id)).toBe(false);
    const restored = restoreLayout(JSON.parse(JSON.stringify(l)))!;
    expect(panesOf(restored.root).flatMap((p) => p.tabs.map((t) => t.content.type))).toEqual(['terminal', 'terminal', 'terminal']);
    expect(restoreLayout({ root: { type: 'pane', id: 'p', tabs: [{ id: 'x', content: { type: 'terminal' } }], active: 'x' }, activePane: 'p' })!.root).toMatchObject({ tabs: [] });
  });

  it('replaces a tab in place, keeping its position and activating it only if it was active', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') }, { type: 'open', content: file('b.md') });
    const pane = findPane(l, l.activePane)!;
    const [a, b] = pane.tabs;
    l = run(l, newId, { type: 'replace', pane: pane.id, tab: b!.id, with: { id: 'new', content: file('c.md') } });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'c.md']);
    expect(findPane(l, l.activePane)!.active).toBe('new');
    l = run(l, newId, { type: 'replace', pane: pane.id, tab: a!.id, with: { id: 'new2', content: file('d.md') } });
    expect(titles(findPane(l, l.activePane))).toEqual(['d.md', 'c.md']);
    expect(findPane(l, l.activePane)!.active).toBe('new');
    expect(run(l, newId, { type: 'replace', pane: pane.id, tab: 'gone', with: { id: 'x', content: file('e.md') } })).toBe(l);
  });

  it('appends newTab tabs at the end, replaces an active newTab when opening content, splits cleanly, and restores', () => {
    const newId = ids();
    let l = run(emptyLayout(newId), newId, { type: 'open', content: file('a.md') }, { type: 'open', content: file('b.md') });
    const pane = findPane(l, l.activePane)!;
    // Activate the first tab, then open a newTab: it appends at the end beside +.
    l = run(l, newId, { type: 'activate', pane: pane.id, tab: pane.tabs[0]!.id }, { type: 'open', content: { type: 'newTab', id: 'nt1' } });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'b.md', 'newTab']);
    // Opening a second newTab appends another distinct tab.
    l = run(l, newId, { type: 'open', content: { type: 'newTab', id: 'nt2' } });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'b.md', 'newTab', 'newTab']);
    // Opening a file while on a newTab replaces it in place.
    l = run(l, newId, { type: 'open', content: file('c.md') });
    expect(titles(findPane(l, l.activePane))).toEqual(['a.md', 'b.md', 'newTab', 'c.md']);
    // Splitting a newTab gives the new pane its own newTab id.
    const ntTab = findPane(l, l.activePane)!.tabs[2]!;
    l = run(l, newId, { type: 'activate', pane: pane.id, tab: ntTab.id }, { type: 'split', pane: pane.id, edge: 'right' });
    const copy = findPane(l, l.activePane)!.tabs[0]!.content;
    expect(copy.type).toBe('newTab');
    expect(copy.type === 'newTab' && copy.id !== 'nt1').toBe(true);
    // Session restore keeps valid newTab entries and drops malformed ones.
    const restored = restoreLayout(JSON.parse(JSON.stringify(l)))!;
    expect(restored).toEqual(l);
    expect(restoreLayout({ root: { type: 'pane', id: 'p', tabs: [{ id: 'x', content: { type: 'newTab' } }], active: 'x' }, activePane: 'p' })!.root).toMatchObject({ tabs: [] });
  });
});
