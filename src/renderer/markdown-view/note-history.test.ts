import { expect, it } from 'vitest';
import type { BufferEvent, BufferStore } from '../../contracts/buffer-store';
import type { LineEnding, WsPath } from '../../contracts/paths';
import { editorHistory } from '../buffer-store/editor-history';
import { joinNoteHistory } from './note-history';

const path = 'a.md' as WsPath;

function file(text: string, eol: LineEnding = 'lf') {
  const listeners = new Set<(event: BufferEvent) => void>();
  const buffer = { path, text, eol, state: 'clean' };
  const emit = (event: unknown) => { for (const fn of [...listeners]) fn(event as BufferEvent); };
  const buffers = {
    lifetime: new AbortController().signal,
    get: () => buffer,
    subscribe(_: WsPath, fn: (event: BufferEvent) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    edit(_: WsPath, next: string) {
      if (next === buffer.text) return;
      buffer.text = next;
      emit({ type: 'changed', buffer });
    },
  } as unknown as BufferStore;
  // Exercise the shared history lifecycle without mounting a DOM editor.
  const pane = () => joinNoteHistory(buffers, path, seed => {
    type Snapshot = { past: string[]; future: string[] };
    let current = buffer.text;
    let history = seed.previousHistory as Snapshot ?? { past: [], future: [] };
    const bytes = () => (history.past.length + history.future.length) * 100;
    const publish = (next: string, past: string[], future: string[]) => {
      current = next;
      history = { past, future };
      seed.reportHistory(bytes());
      buffers.edit(path, next, 'user');
      return true;
    };
    return {
      text: () => current,
      setText(next: string, clear?: boolean) {
        current = next;
        if (clear) history = { past: [], future: [] };
      },
      historySnapshot: () => history,
      restorePeerHistory(snapshot: unknown) { history = snapshot as Snapshot; },
      historyEstimate: bytes, historyBytes: bytes,
      trimHistory(limit: number) {
        history = { past: history.past.slice(Math.max(0, history.past.length - Math.floor(limit / 100))), future: [] };
        return bytes();
      },
      canUndo: () => history.past.length > 0,
      canRedo: () => history.future.length > 0,
      commit: (next: string) => publish(next, [...history.past, current], []),
      undo: () => !!history.past.length && publish(history.past.at(-1)!, history.past.slice(0, -1), [...history.future, current]),
      redo: () => !!history.future.length && publish(history.future.at(-1)!, [...history.past, current], history.future.slice(0, -1)),
    };
  });
  const reload = (next: string) => {
    buffer.text = next;
    emit({ type: 'reloaded', newContent: next });
  };
  return { buffers, buffer, pane, reload };
}

it('undoes and redoes edits from two panes in order, from either pane', () => {
  const { buffer, pane } = file('one two');
  const { peer: left } = pane();
  const { peer: right } = pane();
  left.commit('ONE two');
  right.commit('ONE TWO');
  const states = [left.undo, right.undo, left.redo, right.redo].map((step, i) => {
    step.call(i % 2 ? right : left);
    return buffer.text;
  });
  expect(states).toEqual(['ONE two', 'one two', 'ONE two', 'ONE TWO']);
  expect([left.canRedo(), right.canRedo(), left.canUndo(), right.canUndo()]).toEqual([false, false, true, true]);
});

it('keeps history when one pane closes and when the last one reopens', () => {
  const { buffer, pane } = file('a');
  const first = pane();
  const second = pane();
  first.peer.commit('ab');
  first.leave();
  expect(second.peer.canUndo()).toBe(true);
  second.leave();
  const { peer } = pane();
  expect(peer.undo()).toBe(true);
  expect(buffer.text).toBe('a');
  expect(peer.canUndo()).toBe(false);
});

it('clears every pane on a disk reload or an edit from an unrelated view', () => {
  const { buffers, pane, reload } = file('a');
  const { peer: left } = pane();
  const { peer: right } = pane();
  left.commit('ab');
  reload('disk');
  expect([left, right].map(p => [p.text(), p.canUndo()])).toEqual([['disk', false], ['disk', false]]);
  left.commit('disk!');
  buffers.edit(path, 'canvas', 'user');
  expect([left, right].map(p => [p.text(), p.canUndo()])).toEqual([['canvas', false], ['canvas', false]]);
});

it.each([
  ['crlf', '🌊 a\r\n\r\nb\r\nc'],
  ['mixed', 'a\r\nx\n\r\nb\nc'],
  ['mixed', 'a\rx\r\r\nb\nc'],
  ['crlf', 'a\nx\r\n\rb\r\nc'],
] as const)('keeps %s line endings outside the change exact in %j', (eol, source) => {
  const { buffer, pane } = file(source, eol);
  const { peer } = pane();
  const other = pane().peer;
  const edited = source.replace('b', 'b[^1]') + '!';
  peer.commit(edited);
  expect(buffer.text).toBe(edited);
  expect(other.text()).toBe(edited);
  other.undo();
  expect(buffer.text).toBe(source);
  peer.redo();
  expect(other.text()).toBe(edited);
});

it('drops the oldest steps in every pane when the budget shrinks', async () => {
  const { buffers, buffer, pane } = file('');
  const { peer: left } = pane();
  const { peer: right } = pane();
  for (let i = 0; i < 60; i++) left.commit(buffer.text + i + ',');
  editorHistory(buffers).resize(2000);
  await Promise.resolve();
  expect(left.historyBytes()).toBeLessThanOrEqual(2000);
  expect(right.historyBytes()).toBeLessThanOrEqual(2000);
  expect(right.canUndo()).toBe(true);
  while (right.undo());
  expect(buffer.text).toMatch(/^0,1,/);
  expect(left.canUndo()).toBe(false);
});
