import { lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import type { MarkType, NodeType, Node as PmNode } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, type EditorState, TextSelection } from 'prosemirror-state';
import { EMPTY_FORMAT, type BlockStyle, type FormatAdapter, type FormatState, type ListKind, type MarkKind } from '../view-renderers/FormatToolbar';
import type { RichSurface } from './surface';
import { insertTable } from './tables';

function markActive(state: EditorState, type: MarkType | undefined): boolean {
  if (!type) return false;
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

/** The innermost list around the selection and its item. */
function listAt(state: EditorState): { list: PmNode; listPos: number; item: PmNode } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 1; d--) {
    const node = $from.node(d - 1);
    if (node.type.name === 'bulletList' || node.type.name === 'orderedList') return { list: node, listPos: $from.before(d - 1), item: $from.node(d) };
  }
  return null;
}

const listKind = (at: { list: PmNode; item: PmNode }): ListKind => (at.item.attrs.checked !== null && at.item.attrs.checked !== undefined ? 'check' : at.list.type.name === 'orderedList' ? 'ordered' : 'bullet');

/** What the formatting bar shows for the selection in a rich editor. */
export function richFormat(state: EditorState): FormatState {
  const { schema } = state;
  const parent = state.selection.$from.parent;
  let block: BlockStyle = 'paragraph';
  if (parent.type.name === 'heading') block = `h${Math.min(6, Math.max(1, Number(parent.attrs.level)))}` as BlockStyle;
  else if (parent.type.name === 'codeBlock') block = 'code';
  let quote = false;
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'blockquote') quote = true;
  const at = listAt(state);
  return {
    block,
    marks: {
      bold: markActive(state, schema.marks.bold),
      italic: markActive(state, schema.marks.italic),
      strike: markActive(state, schema.marks.strike),
      code: markActive(state, schema.marks.code),
    },
    link: markActive(state, schema.marks.link),
    list: at ? listKind(at) : null,
    quote,
  };
}

/** Turns the list around the selection into another kind, or wraps the selection in a new one. */
export function toggleList(kind: ListKind): Command {
  return (state, dispatch) => {
    const { schema } = state;
    const listType: NodeType = kind === 'ordered' ? schema.nodes.orderedList! : schema.nodes.bulletList!;
    const item = schema.nodes.listItem!;
    const at = listAt(state);
    if (at && listKind(at) === kind) return liftListItem(item)(state, dispatch);
    if (at) {
      if (!dispatch) return true;
      const tr = state.tr;
      if (at.list.type !== listType) tr.setNodeMarkup(at.listPos, listType, kind === 'ordered' ? { start: 1, spread: at.list.attrs.spread } : { spread: at.list.attrs.spread });
      // Every item of the list takes or drops the checkbox together.
      at.list.forEach((child, offset) => {
        const checked = kind === 'check' ? (child.attrs.checked ?? false) : null;
        tr.setNodeMarkup(at.listPos + 1 + offset, null, { ...child.attrs, checked });
      });
      dispatch(tr.scrollIntoView());
      return true;
    }
    return wrapInList(listType)(state, (tr) => {
      if (!dispatch) return;
      if (kind === 'check') {
        const $pos = tr.selection.$from;
        for (let d = $pos.depth; d > 1; d--) {
          if ($pos.node(d - 1).type === listType) {
            const listPos = $pos.before(d - 1);
            $pos.node(d - 1).forEach((child, offset) => tr.setNodeMarkup(listPos + 1 + offset, null, { ...child.attrs, checked: false }));
            break;
          }
        }
      }
      dispatch(tr.scrollIntoView());
    });
  };
}

export function setLink(url: string): Command {
  return (state, dispatch) => {
    const link = state.schema.marks.link;
    if (!link) return false;
    const { from, to, empty, $from } = state.selection;
    // With the caret in a link, act on the whole link.
    let [a, b] = [from, to];
    if (empty && link.isInSet($from.marks())) {
      const parent = $from.parent;
      const start = $from.start();
      let pos = start;
      parent.forEach((child) => {
        const end = pos + child.nodeSize;
        if (link.isInSet(child.marks) && pos <= from && from <= end) {
          a = Math.min(a === from ? pos : a, pos);
          b = Math.max(b, end);
        }
        pos = end;
      });
    }
    if (!dispatch) return true;
    const tr = state.tr;
    if (!url) {
      tr.removeMark(a, b, link);
    } else if (a === b) {
      tr.insert(a, state.schema.text(url, [link.create({ href: url })]));
      tr.setSelection(TextSelection.create(tr.doc, a + url.length));
    } else {
      tr.removeMark(a, b, link).addMark(a, b, link.create({ href: url }));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

export const insertRule: Command = (state, dispatch) => {
  const { horizontalRule, paragraph } = state.schema.nodes;
  if (!horizontalRule || !paragraph) return false;
  const { $from } = state.selection;
  if ($from.depth < 1) return false;
  if (!dispatch) return true;
  const pos = $from.after(1);
  const tr = state.tr.insert(pos, [horizontalRule.create(), paragraph.create()]);
  dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 2)).scrollIntoView());
  return true;
};

const toggleQuote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'blockquote') return lift(state, dispatch);
  return wrapIn(state.schema.nodes.blockquote!)(state, dispatch);
};

/** The formatting bar's adapter for one rich surface. */
export function richAdapter(surface: RichSurface, listeners: Set<() => void>): FormatAdapter {
  let cached: FormatState = EMPTY_FORMAT;
  let seen: EditorState | null = null;
  const exec = (command: Command) => {
    surface.run(command);
    surface.focus();
  };
  const schema = () => surface.editorView()?.state.schema;
  return {
    state: () => {
      const st = surface.editorView()?.state;
      if (!st || st === seen) return cached;
      seen = st;
      const fresh = richFormat(st);
      if (JSON.stringify(fresh) !== JSON.stringify(cached)) cached = fresh;
      return cached;
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setBlock: (style) => {
      const s = schema();
      if (!s) return;
      if (style === 'paragraph') exec(setBlockType(s.nodes.paragraph!));
      else if (style === 'code') exec(setBlockType(s.nodes.codeBlock!));
      else exec(setBlockType(s.nodes.heading!, { level: Number(style.slice(1)) }));
    },
    toggleMark: (mark: MarkKind) => {
      const type = schema()?.marks[mark];
      if (type) exec(toggleMark(type));
    },
    setLink: (url) => exec(setLink(url)),
    toggleList: (kind) => exec(toggleList(kind)),
    toggleQuote: () => exec(toggleQuote),
    insertRule: () => exec(insertRule),
    insertTable: () => exec(insertTable),
    focus: () => surface.focus(),
  };
}
