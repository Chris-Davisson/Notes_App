import { describe, expect, it, vi } from 'vitest';
import type { BufferStore } from '../../contracts/buffer-store';
import type { CanvasTextNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import { createCanvasDocument } from '../canvas-document';
import { beginColumnMove, cancelColumnMove, finishPageEdit, insertPageColumn, pendingPageEdits, takeMovedColumn } from './page-draft';

const source = 'Notes/Untitled.page' as WsPath;
const destination = 'Notes/Meeting.page' as WsPath;
const column: CanvasTextNode = { type: 'text', id: 'new', text: '', width: 380, height: 60, x: 24, y: 24 };

async function page(path: WsPath, data: object = { nodes: [], edges: [] }) {
  const buffer = { state: 'clean', text: JSON.stringify(data) };
  const edit = vi.fn();
  const buffers = { open: async () => buffer, get: () => buffer, edit, subscribe: () => () => {}, lifetime: new AbortController().signal } as unknown as BufferStore;
  const doc = createCanvasDocument({ path, buffers });
  await Promise.resolve();
  expect(doc.snapshot().status).toBe('ready');
  return { doc, edit };
}

describe('Notebook page drafts', () => {
  it('leaves empty shapes, edges and existing column sizes alone on focus, blur and unmount', async () => {
    const data = {
      nodes: [{ ...column, id: 'empty', 'x-shape': 'diamond' }, { ...column, id: 'text', text: 'Hi', height: 800 }],
      edges: [{ id: 'edge', fromNode: 'empty', toNode: 'text' }],
    };
    const { doc, edit } = await page(source, data);
    const resize = vi.fn();
    finishPageEdit(doc, null, resize);
    finishPageEdit(doc, doc.snapshot().data.nodes[0] as CanvasTextNode, resize);
    expect(insertPageColumn(doc, column)).toBe(false);
    expect(insertPageColumn(doc, { ...column, text: '  \n' })).toBe(false);
    expect(doc.snapshot()).toMatchObject({ data, canUndo: false });
    doc.dispose();
    expect(edit).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
  });

  it('adds a paste verbatim, coalesces typing and undoes without leaving an empty card', async () => {
    const { doc } = await page(source);
    const pasted = { ...column, text: '    code\n\n📝\n' };
    expect(insertPageColumn(doc, pasted)).toBe(true);
    expect(insertPageColumn(doc, pasted)).toBe(false);
    expect(doc.snapshot().data.nodes).toEqual([pasted]);
    doc.apply({ type: 'editText', id: column.id, text: pasted.text + 'Next' }, { merge: 'text:new' });
    const resize = vi.fn();
    finishPageEdit(doc, pasted, resize);
    expect(resize).not.toHaveBeenCalled();
    finishPageEdit(doc, doc.snapshot().data.nodes[0] as CanvasTextNode, resize);
    expect(resize).toHaveBeenCalledOnce();
    doc.undo();
    expect(doc.snapshot().data.nodes).toEqual([]);
    doc.dispose();
  });

  it('hands typing across a slow rename to the correct tab and path once, even before tree refresh finishes', async () => {
    const original = await page(source);
    const move = beginColumnMove('workspace', 'tab-a', destination, column);
    expect(pendingPageEdits('workspace')).toBeUndefined();
    await Promise.resolve();
    move.node = { ...column, text: 'First words' };
    const close = vi.fn();
    const leaving = pendingPageEdits('workspace')!.then(close);
    expect(pendingPageEdits('other')).toBeUndefined();
    expect(takeMovedColumn('tab-b', destination)).toBeUndefined();
    expect(takeMovedColumn('tab-a', source)).toBeUndefined();
    original.doc.dispose();
    expect(original.edit).not.toHaveBeenCalled();
    const next = await page(destination);
    expect(close).not.toHaveBeenCalled();
    const received = takeMovedColumn('tab-a', destination)!;
    expect(received.focus).toBe(true);
    expect(insertPageColumn(next.doc, received.node)).toBe(true);
    await leaving;
    expect(next.edit).toHaveBeenCalledBefore(close);
    expect(pendingPageEdits('workspace')).toBeUndefined();
    expect(next.doc.snapshot().data.nodes).toEqual([{ ...column, text: 'First words' }]);
    expect(takeMovedColumn('tab-a', destination)).toBeUndefined();
    expect(cancelColumnMove('tab-a', move)).toBe(false);
    next.doc.dispose();
  });

  it('stops navigation when a renamed page cannot be read and preserves the text until recovered', async () => {
    const move = beginColumnMove('workspace', 'tab-b', destination, { ...column, text: 'Recover me' });
    const leaving = pendingPageEdits('workspace');
    move.finish(false);
    expect(await leaving).toBe(false);
    expect(await pendingPageEdits('workspace')).toBe(false);
    expect(move.node.text).toBe('Recover me');
    expect(cancelColumnMove('tab-b', move)).toBe(true);
    expect(pendingPageEdits('workspace')).toBeUndefined();
  });

  it('keeps a cancelled rename on the original page and never routes its draft into a different page', async () => {
    const { doc } = await page(source);
    const move = beginColumnMove('workspace', 'tab-c', destination, column);
    move.node = { ...column, text: 'Pasted before cancellation' };
    const leaving = pendingPageEdits('workspace')!;
    expect(cancelColumnMove('tab-c', move)).toBe(true);
    expect(insertPageColumn(doc, move.node)).toBe(true);
    await leaving;
    expect(pendingPageEdits('workspace')).toBeUndefined();
    expect(doc.snapshot().data.nodes).toEqual([move.node]);
    expect(takeMovedColumn('tab-c', destination)).toBeUndefined();
    doc.dispose();
  });
});
