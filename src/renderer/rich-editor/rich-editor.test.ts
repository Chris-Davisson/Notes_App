import { Fragment, Node as PmNode, type Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import type { WorkerRequest, WorkerResponse } from '../../contracts/rich-editor';
import { schema as bridgeSchema, textSchema as bridgeTextSchema } from '../../shared/md-bridge/schema';
import { linkTarget, type RichContext, resolveWiki } from './context';
import { editorSchema, editorTextSchema, topLevel } from './schema';
import { spliceFor, syncTransaction } from './surface';
import { addColumn, addRow, deleteColumn, deleteRow, insertTable } from './tables';
import { candidates, linkFor } from './wiki-input';
import { answer, resetSessions } from './worker-core';

const p = (s: string) => s as WsPath;
let nextId = 1;
type Req = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;
function ask<R extends Req>(req: R): Extract<WorkerResponse, { ok: true; op: R['op'] }> {
  const res = answer({ ...req, id: nextId++ } as WorkerRequest);
  if (!res.ok) throw new Error(res.error);
  return res as Extract<WorkerResponse, { ok: true; op: R['op'] }>;
}

function shape(s: Schema) {
  const nodes: Record<string, unknown> = {};
  s.spec.nodes.forEach((name, spec) => {
    nodes[name] = { content: spec.content, group: spec.group, marks: spec.marks, inline: spec.inline, atom: spec.atom, attrs: spec.attrs, code: spec.code };
  });
  const marks: Record<string, unknown> = {};
  s.spec.marks.forEach((name, spec) => {
    marks[name] = { attrs: spec.attrs, inclusive: spec.inclusive };
  });
  return { nodes, marks, order: { nodes: Object.keys(nodes), marks: Object.keys(marks) } };
}

describe('editor schema (Phase 4 decision 1)', () => {
  it('equals md-bridge’s schema in names, order, content, groups and attributes', () => {
    expect(shape(editorSchema)).toEqual(shape(bridgeSchema));
    expect(shape(editorTextSchema)).toEqual(shape(bridgeTextSchema));
  });

  it('takes every corpus document across the worker boundary as JSON', () => {
    const corpus = import.meta.glob<string>('../../../fixtures/md-corpus/*.md', { query: '?raw', import: 'default', eager: true });
    resetSessions();
    const names = Object.keys(corpus).filter((f) => !f.endsWith('REPORT.md'));
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      const text = corpus[name]!.replace(/^\uFEFF/, '');
      const opened = ask({ op: 'open', key: name, kind: 'md', text, eol: 'lf' });
      const doc = PmNode.fromJSON(editorSchema, opened.doc);
      doc.check();
      expect(PmNode.fromJSON(editorSchema, doc.toJSON()).eq(doc)).toBe(true);
    }
  });
});

describe('worker sessions (Phase 4 decisions 2–5)', () => {
  beforeEach(() => resetSessions());
  const text = '# Notes\n\n* one\n* two\n\nA paragraph with __bold__.\n\nLast line.\n';

  function edit(doc: PmNode, index: number, f: (block: PmNode) => PmNode): PmNode {
    const blocks = topLevel(doc);
    blocks[index] = f(blocks[index]!);
    return doc.type.create(null, blocks);
  }

  it('opens, gates, and saves a one-word edit as a one-line patch in the file’s own style', () => {
    const opened = ask({ op: 'open', key: 'k', kind: 'md', text, eol: 'lf' });
    expect(ask({ op: 'gate', key: 'k' }).roundTrip.ok).toBe(true);
    const doc = PmNode.fromJSON(editorSchema, opened.doc);
    const next = edit(doc, 3, (b) => b.copy(b.content.append(Fragment.from(editorSchema.text(' More')))));
    const res = ask({ op: 'save', key: 'k', splice: spliceFor(doc, next) });
    expect(res.save).toEqual({ mode: 'blocks', text: text.replace('Last line.', 'Last line. More') });
    // The session moved on: the same document saves as unchanged.
    expect(ask({ op: 'save', key: 'k', splice: spliceFor(next, next) }).save.mode).toBe('unchanged');
  });

  it('holds a whole-file save until accepted', () => {
    // Merging two lists with the same bullet only by deleting what separates them cannot patch below the root.
    const t = '- a\n\npara\n\n- b\n';
    const opened = ask({ op: 'open', key: 'w', kind: 'md', text: t, eol: 'lf' });
    const doc = PmNode.fromJSON(editorSchema, opened.doc);
    const blocks = topLevel(doc);
    const next = doc.type.create(null, [blocks[0]!, blocks[2]!]);
    const res = ask({ op: 'save', key: 'w', splice: spliceFor(doc, next) }).save;
    if (res.mode === 'wholeFile') {
      expect(res.reason).toMatch(/patch/);
      ask({ op: 'accept', key: 'w' });
      expect(ask({ op: 'save', key: 'w', splice: spliceFor(next, next) }).save).toEqual({ mode: 'unchanged', text: res.text });
    } else {
      // md-bridge found a patch that verifies (neighbour re-serialization): also correct.
      expect(res.mode).toBe('blocks');
    }
  });

  it('syncs to new text and reports its gate', () => {
    ask({ op: 'open', key: 's', kind: 'md', text, eol: 'lf' });
    const res = ask({ op: 'sync', key: 's', text: `${text}\nAdded by an agent.\n`, eol: 'lf' });
    expect(res.roundTrip.ok).toBe(true);
    expect(PmNode.fromJSON(editorSchema, res.doc).childCount).toBe(5);
  });

  it('saves .txt line by line', () => {
    const t = 'one\r\ntwo\r\n';
    const opened = ask({ op: 'open', key: 't', kind: 'txt', text: t, eol: 'crlf' });
    const doc = PmNode.fromJSON(editorTextSchema, opened.doc);
    const next = edit(doc, 1, (b) => b.copy(Fragment.from(editorTextSchema.text('two!'))));
    expect(ask({ op: 'save', key: 't', splice: spliceFor(doc, next) }).save).toEqual({ mode: 'blocks', text: 'one\r\ntwo!\r\n' });
  });

  it('parses pasted Markdown into a document', () => {
    const res = ask({ op: 'parse', text: '**bold** and [x](y.md)' });
    const doc = PmNode.fromJSON(editorSchema, res.doc);
    expect(doc.firstChild!.firstChild!.marks.map((m) => m.type.name)).toEqual(['bold']);
  });

  it('answers an unknown session with an error, not a crash', () => {
    expect(answer({ id: 1, op: 'gate', key: 'none' })).toMatchObject({ ok: false });
  });
});

describe('sync and splices (Phase 4 decision 6)', () => {
  const para = (t: string) => editorSchema.nodes.paragraph!.create(null, editorSchema.text(t));
  const doc = (...ts: string[]) => editorSchema.nodes.doc!.create(null, ts.map(para));

  it('replaces only the changed top-level blocks, outside history', () => {
    const state = EditorState.create({ doc: doc('a', 'b', 'c') });
    const kept = state.doc.child(0);
    const tr = syncTransaction(state, doc('a', 'B', 'c', 'd'))!;
    expect(tr.getMeta('addToHistory')).toBe(false);
    const next = state.apply(tr);
    expect(next.doc.eq(doc('a', 'B', 'c', 'd'))).toBe(true);
    expect(next.doc.child(0)).toBe(kept);
    expect(syncTransaction(next, doc('a', 'B', 'c', 'd'))).toBeNull();
  });

  it('keeps the cursor in an unchanged block', () => {
    const start = EditorState.create({ doc: doc('a', 'b', 'c') });
    const state = start.apply(start.tr.setSelection(TextSelection.create(start.doc, 8)));
    const next = state.apply(syncTransaction(state, doc('A', 'b', 'c'))!);
    expect(next.selection.from).toBe(8);
  });

  it('sends only blocks that are not the ones the worker has', () => {
    const sent = doc('a', 'b', 'c');
    const blocks = topLevel(sent);
    const next = editorSchema.nodes.doc!.create(null, [blocks[0]!, para('x'), para('y'), blocks[2]!]);
    expect(spliceFor(sent, next)).toEqual({ from: 1, to: 2, nodes: [para('x').toJSON(), para('y').toJSON()] });
  });
});

describe('[[ input (Phase 4 decision 11)', () => {
  const files = ['notes/todo.md', 'notes/sub/todo.md', 'other/todo.md', 'notes/ideas.md', 'img/pic.png'].map(p);

  it('lists every same-named file with its folder, the note’s own folder first', () => {
    const list = candidates(files, p('notes/index.md'), 'todo');
    expect(list.map((c) => c.path)).toEqual(['notes/todo.md', 'other/todo.md', 'notes/sub/todo.md']);
    expect(list[0]).toMatchObject({ name: 'todo.md', folder: 'notes' });
  });

  it('writes a standard relative link, encoded where needed', () => {
    expect(linkFor(p('notes/index.md'), p('notes/sub/todo.md'))).toEqual({ label: 'todo', href: './sub/todo.md' });
    expect(linkFor(p('notes/index.md'), p('other/My Note.md'))).toEqual({ label: 'My Note', href: '../other/My%20Note.md' });
  });
});

describe('links and wikilinks (Phase 4 decision 10, VISION Clarification 7)', () => {
  const stat = (path: WsPath) => ({ path, kind: 'file' as const, size: 1, mtimeMs: 1 });
  const all = ['a/one.md', 'x/dup.md', 'y/dup.md'].map(p);
  const files = { stat: (q: WsPath) => (all.includes(q) ? stat(q) : undefined), subscribe: () => () => {}, files: () => all };
  const ctx: RichContext = { basePath: p('a/note.md'), workspaceId: 'w', files, definitions: () => ({}), open: () => {}, openExternal: () => {} };

  it('sends web and mail links out, workspace paths in, and nothing else anywhere', () => {
    expect(linkTarget(ctx, 'https://example.com')).toEqual({ type: 'external', url: 'https://example.com' });
    expect(linkTarget(ctx, 'mailto:a@b.c')).toEqual({ type: 'external', url: 'mailto:a@b.c' });
    expect(linkTarget(ctx, 'one.md#part')).toEqual({ type: 'file', path: 'a/one.md' });
    expect(linkTarget(ctx, 'file:///C:/x.exe')).toEqual({ type: 'none' });
    expect(linkTarget(ctx, '#heading')).toEqual({ type: 'none' });
  });

  it('resolves wikilinks by name and shows ambiguity instead of guessing', () => {
    expect(resolveWiki(files, 'one|Alias')).toEqual({ status: 'resolved', path: 'a/one.md' });
    expect(resolveWiki(files, 'dup')).toMatchObject({ status: 'ambiguous' });
    expect(resolveWiki(files, 'y/dup')).toEqual({ status: 'resolved', path: 'y/dup.md' });
    expect(resolveWiki(files, 'none')).toEqual({ status: 'broken' });
  });
});

describe('tables (Phase 4 decision 9)', () => {
  const s = editorSchema;
  const row = (header: boolean, ...cells: string[]) => s.nodes.tableRow!.create(null, cells.map((c) => (header ? s.nodes.tableHeader! : s.nodes.tableCell!).create(null, c ? s.text(c) : null)));
  const table = s.nodes.table!.create({ align: [null, null] }, [row(true, 'h1', 'h2'), row(false, 'a', 'b')]);
  const start = () => {
    const doc = s.nodes.doc!.create(null, [table]);
    const st = EditorState.create({ doc });
    // Inside cell (1, 0): table 0, row0 1..?, so find the position of "a".
    let at = 0;
    doc.descendants((n, pos) => {
      if (n.isText && n.text === 'a') at = pos;
    });
    return st.apply(st.tr.setSelection(TextSelection.create(doc, at)));
  };
  const run = (cmd: typeof deleteRow, st = start()) => {
    let out = st;
    expect(cmd(st, (tr) => (out = st.apply(tr)))).toBe(true);
    return out.doc.firstChild!;
  };
  const texts = (t: PmNode) => {
    const rows: string[][] = [];
    t.forEach((r) => {
      const cells: string[] = [];
      r.forEach((c) => cells.push(`${c.type.name === 'tableHeader' ? 'H' : ''}${c.textContent}`));
      rows.push(cells);
    });
    return rows;
  };

  it('adds and deletes rows below the header row', () => {
    expect(texts(run(addRow(true)))).toEqual([['Hh1', 'Hh2'], ['a', 'b'], ['', '']]);
    expect(texts(run(addRow(false)))).toEqual([['Hh1', 'Hh2'], ['', ''], ['a', 'b']]);
    expect(deleteRow(start())).toBe(false);
  });

  it('adds and deletes columns, header cells in the header row, alignment kept per column', () => {
    const t = run(addColumn(true));
    expect(texts(t)).toEqual([['Hh1', 'H', 'Hh2'], ['a', '', 'b']]);
    expect(t.attrs.align).toEqual([null, null, null]);
    expect(texts(run(deleteColumn))).toEqual([['Hh2'], ['b']]);
  });

  it('inserts a table with a header row', () => {
    const st = EditorState.create({ doc: s.nodes.doc!.create(null, [s.nodes.paragraph!.create(null, s.text('x'))]) });
    let out = st;
    expect(insertTable(st, (tr) => (out = st.apply(tr)))).toBe(true);
    expect(texts(out.doc.child(1))).toEqual([['H', 'H'], ['', '']]);
  });
});
