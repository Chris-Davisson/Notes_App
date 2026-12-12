import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { insertRule, richFormat, setLink, toggleList } from './format';
import { schemaFor } from './schema';
import type { Node as PmNode } from 'prosemirror-model';

const schema = schemaFor('md');
const n = schema.nodes;
const p = (text: string, marks: string[] = []) => n.paragraph!.create(null, text ? schema.text(text, marks.map((m) => schema.marks[m]!.create())) : null);

function stateAt(doc: PmNode, pos: number, to = pos): EditorState {
  const state = EditorState.create({ schema, doc });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos, to)));
}
const run = (state: EditorState, command: Command): EditorState => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
};

describe('rich formatting bar', () => {
  it('reads block, marks, list and quote at the caret', () => {
    const doc = n.doc!.create(null, [n.heading!.create({ level: 3 }, schema.text('Title')), p('bold', ['bold'])]);
    expect(richFormat(stateAt(doc, 2)).block).toBe('h3');
    expect(richFormat(stateAt(doc, 10)).marks.bold).toBe(true);
    const quoted = n.doc!.create(null, [n.blockquote!.create(null, [p('q')])]);
    expect(richFormat(stateAt(quoted, 2)).quote).toBe(true);
  });

  it('makes a paragraph a list, changes its kind, and lifts it out', () => {
    const doc = n.doc!.create(null, [p('item')]);
    const bullet = run(stateAt(doc, 2), toggleList('bullet'));
    expect(richFormat(bullet).list).toBe('bullet');
    const ordered = run(bullet, toggleList('ordered'));
    expect(richFormat(ordered).list).toBe('ordered');
    const check = run(ordered, toggleList('check'));
    expect(richFormat(check).list).toBe('check');
    const off = run(check, toggleList('check'));
    expect(richFormat(off).list).toBeNull();
  });

  it('links the selection and unlinks it', () => {
    const doc = n.doc!.create(null, [p('see here')]);
    const linked = run(stateAt(doc, 5, 9), setLink('https://x.dev'));
    expect(richFormat(stateAt(linked.doc, 7)).link).toBe(true);
    const unlinked = run(stateAt(linked.doc, 7), setLink(''));
    expect(richFormat(stateAt(unlinked.doc, 7)).link).toBe(false);
  });

  it('inserts a horizontal line after the block', () => {
    const doc = n.doc!.create(null, [p('a')]);
    const next = run(stateAt(doc, 1), insertRule);
    expect(next.doc.child(1).type.name).toBe('horizontalRule');
  });
});
