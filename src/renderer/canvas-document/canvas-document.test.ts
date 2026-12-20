import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CanvasCommand, CanvasDocument, CanvasNode } from '../../contracts/canvas';
import type { EventMap, InvokeArgs, InvokeChannel, InvokeResult } from '../../contracts/ipc';
import type { WsPath } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import { editorHistory } from '../buffer-store/editor-history';
import { createBufferStore } from '../buffer-store';
import { createCanvasDocument } from '.';

const PATH = 'boards/plan.canvas' as WsPath;

/** In-memory disk behind fs:readText/fs:writeText, with an agent that edits it. */
function fakeDisk(text: string, extra: { readOnly?: 'tooLarge' } = {}) {
  let clock = 1000;
  let file = { text, mtimeMs: clock++ };
  let external: ((changes: FileChange[]) => void) | null = null;
  const writes: string[] = [];
  const invoke = vi.fn(async <C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> => {
    if (channel === 'fs:readText') {
      return { ok: true, content: { path: PATH, text: file.text, bom: false, eol: 'lf', size: file.text.length, mtimeMs: file.mtimeMs, ...extra } } as InvokeResult<C>;
    }
    if (channel === 'fs:writeText') {
      const req = args[0] as InvokeArgs<'fs:writeText'>[0];
      file = { text: req.text, mtimeMs: clock++ };
      writes.push(req.text);
      return { ok: true, stat: { path: PATH, kind: 'file', size: req.text.length, mtimeMs: file.mtimeMs } } as InvokeResult<C>;
    }
    throw new Error(`unexpected ${channel}`);
  });
  const on = <C extends keyof EventMap>(channel: C, listener: (...payload: EventMap[C]) => void) => {
    if (channel === 'watcher:externalChanges') external = listener as never;
    return () => {};
  };
  const buffers = createBufferStore({ sessionId: 'test', api: { invoke, on } as never, autosaveDebounceMs: 10, caseInsensitive: false });
  buffers.connect();
  return {
    buffers,
    writes,
    disk: () => file.text,
    agentWrites(next: string) {
      file = { text: next, mtimeMs: clock++ };
      external?.([{ type: 'update', stat: { path: PATH, kind: 'file', size: next.length, mtimeMs: file.mtimeMs } }]);
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

async function open(text: string, extra: { readOnly?: 'tooLarge' } = {}) {
  const disk = fakeDisk(text, extra);
  const doc = createCanvasDocument({ path: PATH, buffers: disk.buffers });
  await vi.waitFor(() => expect(doc.snapshot().status).not.toBe('loading'));
  return { ...disk, doc, save: async () => (await settle(), await disk.buffers.flushAll()) };
}

let docs: CanvasDocument[] = [];
afterEach(() => {
  docs.forEach((d) => d.dispose());
  docs = [];
});

// A hand-written board in the JSON Canvas spec's style: tabs, CRLF, unknown fields, and key order a serializer would not pick.
const HAND = [
  '{',
  '\t"x-board": {"theme": "dusk"},',
  '\t"edges": [',
  '\t\t{"id": "e1", "fromNode": "a", "toNode": "b", "label": "uses", "x-weight": 2}',
  '\t],',
  '\t"nodes": [',
  '\t\t{"type": "text", "id": "a", "text": "# Plan", "x": 0, "y": 0, "width": 250, "height": 60, "x-view": "rich"},',
  '\t\t{"id": "b", "type": "file", "file": "notes/b.md", "x": 300, "y": 0, "width": 400, "height": 400},',
  '\t\t{"id": "broken", "type": "text", "text": "agent forgot x"},',
  '\t\t{"id": "g", "type": "group", "label": "Area", "x": -50, "y": -50, "width": 800, "height": 500}',
  '\t]',
  '}',
].join('\r\n');

describe('canvas-document', () => {
  it('retains undo and redo across unmounts with unchanged buffer content', async () => {
    const { doc, buffers } = await open(HAND);
    doc.apply({ type: 'editText', id: 'a', text: 'changed' });
    doc.dispose();
    const again = createCanvasDocument({ path: PATH, buffers });
    await vi.waitFor(() => expect(again.snapshot().canUndo).toBe(true));
    expect(again.undo()).toBe(true);
    again.dispose();
    const last = createCanvasDocument({ path: PATH, buffers });
    docs.push(last);
    await vi.waitFor(() => expect(last.snapshot().canRedo).toBe(true));
    expect(last.redo()).toBe(true);
    expect(last.snapshot().data.nodes[0]).toMatchObject({ text: 'changed' });
  });

  it('applies a smaller shared budget to both stacks without changing the board', async () => {
    const { doc, buffers } = await open(HAND);
    docs.push(doc);
    doc.apply({ type: 'editText', id: 'a', text: 'first' });
    doc.apply({ type: 'editText', id: 'a', text: 'second' });
    expect(doc.undo()).toBe(true);
    expect(doc.snapshot()).toMatchObject({ canUndo: true, canRedo: true });
    editorHistory(buffers).resize(1);
    expect(doc.snapshot()).toMatchObject({ canUndo: false, canRedo: false });
    expect(doc.snapshot().data.nodes[0]).toMatchObject({ text: 'first' });
    await settle();
    expect(buffers.get(PATH)?.text).toContain('first');
  });

  it('loads without dirtying the buffer, and writes nothing until a command', async () => {
    const { doc, buffers, writes, save } = await open(HAND);
    docs.push(doc);
    const s = doc.snapshot();
    expect(s.status).toBe('ready');
    expect(s.data.nodes.map((n) => n.id)).toEqual(['a', 'b', 'g']);
    expect(s.data.edges.map((e) => e.id)).toEqual(['e1']);
    expect(buffers.get(PATH)?.state).toBe('clean');
    await save();
    expect(writes).toEqual([]);
  });

  it('saves an edit keeping indentation, CRLF, key order, unknown fields and malformed nodes; reload gives the same model', async () => {
    const { doc, disk, save } = await open(HAND);
    docs.push(doc);
    expect(doc.apply({ type: 'move', positions: { a: { x: 10.4, y: 20.6 } } })).toBe(true);
    await save();
    const text = disk();
    expect(text).toContain('\r\n\t"x-board": {\r\n\t\t"theme": "dusk"\r\n\t},');
    expect(text.indexOf('"edges"')).toBeLessThan(text.indexOf('"nodes"'));
    expect(text).toContain('"x-weight": 2');
    expect(text).toContain('"agent forgot x"');
    const a = JSON.parse(text).nodes[0];
    expect(Object.keys(a)).toEqual(['type', 'id', 'text', 'x', 'y', 'width', 'height', 'x-view']);
    expect(a).toMatchObject({ x: 10, y: 21 });
    expect(text.endsWith('}')).toBe(true);

    const again = createCanvasDocument({ path: PATH, buffers: fakeDisk(text).buffers });
    docs.push(again);
    await vi.waitFor(() => expect(again.snapshot().status).toBe('ready'));
    expect(again.snapshot().data).toEqual(doc.snapshot().data);
  });

  it('keeps unchanged nodes as the same objects', async () => {
    const { doc } = await open(HAND);
    docs.push(doc);
    const before = doc.snapshot().data.nodes;
    doc.apply({ type: 'move', positions: { a: { x: 5, y: 5 } } });
    const after = doc.snapshot().data.nodes;
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(doc.apply({ type: 'move', positions: { a: { x: 5, y: 5 } } })).toBe(false);
  });

  it('undoes and redoes every command back to the exact file', async () => {
    const { doc, disk, save } = await open(HAND);
    docs.push(doc);
    const node: CanvasNode = { id: 'n', type: 'text', text: 'new', x: 1, y: 2, width: 100, height: 50 };
    const commands: CanvasCommand[] = [
      { type: 'add', nodes: [node], edges: [{ id: 'e2', fromNode: 'n', toNode: 'a' }] },
      { type: 'resize', id: 'b', rect: { x: 300, y: 10, width: 500, height: 300 } },
      { type: 'editText', id: 'a', text: '# Plan v2' },
      { type: 'connect', edge: { id: 'e3', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left' } },
      { type: 'label', id: 'e1', label: '' },
      { type: 'label', id: 'g', label: 'Renamed' },
      { type: 'group', group: { id: 'g2', type: 'group', x: 0, y: 0, width: 10, height: 10 } },
      { type: 'replace', node: { id: 'a', type: 'file', file: 'notes/plan.md', x: 0, y: 0, width: 250, height: 60 } },
      { type: 'delete', nodeIds: ['b'], edgeIds: [] },
    ];
    for (const c of commands) expect(doc.apply(c)).toBe(true);
    const data = doc.snapshot().data;
    expect(data.nodes.map((n) => n.id)).toEqual(['g2', 'a', 'g', 'n']);
    // Deleting b took e1, e3 with it; e2 stays.
    expect(data.edges.map((e) => e.id)).toEqual(['e2']);
    expect(data.nodes.find((n) => n.id === 'g')).toMatchObject({ label: 'Renamed' });

    while (doc.undo());
    expect(doc.snapshot().canUndo).toBe(false);
    await save();
    expect(disk()).toBe(JSON.stringify(JSON.parse(HAND), null, '\t').replace(/\n/g, '\r\n'));
    expect(JSON.parse(disk())).toEqual(JSON.parse(HAND));

    while (doc.redo());
    expect(doc.snapshot().data).toEqual(data);
    // A new command clears redo.
    doc.undo();
    doc.apply({ type: 'move', positions: { n: { x: 0, y: 0 } } });
    expect(doc.snapshot().canRedo).toBe(false);
  });

  it('merges typing into one undo step until sealed', async () => {
    const { doc } = await open(HAND);
    docs.push(doc);
    for (const text of ['#', '# P', '# Pl']) doc.apply({ type: 'editText', id: 'a', text }, { merge: 'text:a' });
    doc.seal();
    doc.apply({ type: 'editText', id: 'a', text: '# Pla' }, { merge: 'text:a' });
    doc.undo();
    expect(doc.snapshot().data.nodes[0]).toMatchObject({ text: '# Pl' });
    doc.undo();
    expect(doc.snapshot().data.nodes[0]).toMatchObject({ text: '# Plan' });
  });

  it('reloads on an external change and clears its undo stack', async () => {
    const { doc, agentWrites } = await open(HAND);
    docs.push(doc);
    doc.apply({ type: 'move', positions: { a: { x: 1, y: 1 } } });
    await vi.waitFor(() => expect(doc.snapshot().canUndo).toBe(true));
    await new Promise((r) => setTimeout(r, 50)); // autosave
    agentWrites(JSON.stringify({ nodes: [{ id: 'z', type: 'text', text: 'agent', x: 0, y: 0, width: 1, height: 1 }], edges: [] }));
    await vi.waitFor(() => expect(doc.snapshot().data.nodes.map((n) => n.id)).toEqual(['z']));
    expect(doc.snapshot().canUndo).toBe(false);
    expect(doc.undo()).toBe(false);
  });

  it('opens an empty file as an empty board, and reports a file that is not a board', async () => {
    const empty = await open('');
    docs.push(empty.doc);
    expect(empty.doc.snapshot()).toMatchObject({ status: 'ready', data: { nodes: [], edges: [] } });
    empty.doc.apply({ type: 'add', nodes: [{ id: 'a', type: 'text', text: 'hi', x: 0, y: 0, width: 1, height: 1 }] });
    await empty.save();
    expect(empty.disk()).toBe('{\n\t"nodes": [\n\t\t{\n\t\t\t"id": "a",\n\t\t\t"type": "text",\n\t\t\t"text": "hi",\n\t\t\t"x": 0,\n\t\t\t"y": 0,\n\t\t\t"width": 1,\n\t\t\t"height": 1\n\t\t}\n\t],\n\t"edges": []\n}\n');

    const bad = await open('{ "nodes": [ }');
    docs.push(bad.doc);
    expect(bad.doc.snapshot().status).toBe('invalid');
    expect(bad.doc.apply({ type: 'move', positions: {} })).toBe(false);

    const notList = await open('{ "nodes": {} }');
    docs.push(notList.doc);
    expect(notList.doc.snapshot()).toMatchObject({ status: 'invalid', error: '"nodes" must be a list' });
  });

  it('refuses commands on a read-only (too large) board', async () => {
    const { doc } = await open(HAND, { readOnly: 'tooLarge' });
    docs.push(doc);
    expect(doc.snapshot()).toMatchObject({ status: 'ready', readOnly: true });
    expect(doc.apply({ type: 'move', positions: { a: { x: 1, y: 1 } } })).toBe(false);
  });

  it('styles nodes and edges, reorders cards above groups, and undoes back to exact JSON', async () => {
    const { doc, disk, save } = await open(HAND);
    docs.push(doc);
    expect(doc.apply({ type: 'style', nodeIds: ['a'], edgeIds: ['e1'], patch: { color: '5', 'x-line': 'animated', 'x-curve': 'step' } })).toBe(true);
    expect(doc.snapshot().data.nodes.find((n) => n.id === 'a')).toMatchObject({ color: '5' });
    expect(doc.snapshot().data.edges[0]).toMatchObject({ color: '5', 'x-line': 'animated', 'x-curve': 'step' });

    // Move 'a' to front (after 'b' and 'g'), then back (still after any leading groups).
    expect(doc.apply({ type: 'reorder', nodeIds: ['a'], order: 'front' })).toBe(true);
    expect(doc.snapshot().data.nodes.map((n) => n.id)).toEqual(['b', 'g', 'a']);

    // Clear color via undefined
    expect(doc.apply({ type: 'style', nodeIds: ['a'], patch: { color: undefined } })).toBe(true);
    expect('color' in doc.snapshot().data.nodes.find((n) => n.id === 'a')!).toBe(false);

    while (doc.undo());
    await save();
    expect(JSON.parse(disk())).toEqual(JSON.parse(HAND));
  });
});
