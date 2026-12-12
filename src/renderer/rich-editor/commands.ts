import { baseKeymap, chainCommands, exitCode, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { redo, undo } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType, Node as PmNode, Schema } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { type Command, type EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { tableKeymap } from './tables';

/**
 * Block: rich-editor. Typing Markdown shortcuts turns into formatting
 * (VISION §1 goal 2: you never need to see the syntax), plus the keymaps for
 * marks, lists, checklists and history. `.txt` gets history and plain lines only.
 */

/** `**x**` → bold x: the closing delimiter typed after text wraps it in the mark. */
function markRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const [whole, , inner] = match;
    if (!inner || !whole) return null;
    const lead = whole.indexOf(match[1]!);
    const from = start + lead;
    const tr = state.tr.delete(from + match[1]!.length + inner.length, end).delete(from, from + match[1]!.length);
    tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type);
    return tr;
  });
}

function checklistRule(schema: Schema): InputRule {
  // `[ ] ` or `[x] ` at the start of a list item makes it a checklist item.
  return new InputRule(/^\[( |x|X)\]\s$/, (state, match, start, end) => {
    const $from = state.doc.resolve(start);
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type === schema.nodes.listItem) {
        return state.tr.delete(start, end).setNodeMarkup($from.before(d), null, { ...node.attrs, checked: match[1] !== ' ' });
      }
    }
    // Outside a list: start a one-item checklist.
    const { bulletList, listItem, paragraph } = schema.nodes;
    if (!bulletList || !listItem || !paragraph || $from.parent.type !== paragraph) return null;
    const item = listItem.create({ checked: match[1] !== ' ' }, paragraph.create());
    const tr = state.tr.replaceWith($from.before(), $from.after(), bulletList.create(null, item));
    return tr.setSelection(TextSelection.near(tr.doc.resolve($from.before() + 3)));
  });
}

export function markdownInputRules(schema: Schema): Plugin {
  const n = schema.nodes;
  const m = schema.marks;
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,6})\s$/, n.heading!, (match) => ({ level: match[1]!.length })),
      wrappingInputRule(/^\s*>\s$/, n.blockquote!),
      wrappingInputRule(/^\s*([-+*])\s$/, n.bulletList!),
      wrappingInputRule(
        /^(\d+)\.\s$/,
        n.orderedList!,
        (match) => ({ start: Number(match[1]) }),
        (match, node) => node.childCount + (node.attrs.start as number) === Number(match[1]),
      ),
      checklistRule(schema),
      textblockTypeInputRule(/^```([\w-]+)?\s$/, n.codeBlock!, (match) => ({ language: match[1] ?? null })),
      new InputRule(/^(?:---|\*\*\*|___)$/, (state, _match, start) => {
        const $start = state.doc.resolve(start);
        if ($start.parent.type !== n.paragraph) return null;
        return state.tr.replaceWith($start.before(), $start.after(), [n.horizontalRule!.create(), n.paragraph!.create()]).scrollIntoView();
      }),
      markRule(/(?:^|[^*])(\*\*)([^*]+)\*\*$/, m.bold!),
      markRule(/(?:^|[^_])(__)([^_]+)__$/, m.bold!),
      markRule(/(?:^|[^*])(\*)([^*\s][^*]*)\*$/, m.italic!),
      markRule(/(?:^|[^_\w])(_)([^_\s][^_]*)_$/, m.italic!),
      markRule(/(?:^|[^~])(~~)([^~]+)~~$/, m.strike!),
      markRule(/(?:^|[^`])(`)([^`]+)`$/, m.code!),
    ],
  });
}

/** Toggles the checklist item the cursor is in. */
export const toggleChecked: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === 'listItem' && node.attrs.checked !== null) {
      dispatch?.(state.tr.setNodeMarkup($from.before(d), null, { ...node.attrs, checked: !node.attrs.checked }));
      return true;
    }
  }
  return false;
};

/** Enter in an empty checklist item's successor keeps it a checklist item, unchecked. */
function splitItem(schema: Schema): Command {
  const split = splitListItem(schema.nodes.listItem!);
  return (state, dispatch) =>
    split(state, (tr) => {
      if (!dispatch) return;
      const $pos = tr.selection.$from;
      for (let d = $pos.depth; d > 0; d--) {
        const node = $pos.node(d);
        if (node.type === schema.nodes.listItem) {
          if (node.attrs.checked === true) tr.setNodeMarkup($pos.before(d), null, { ...node.attrs, checked: false });
          break;
        }
      }
      dispatch(tr);
    });
}

const insertHardBreak =
  (schema: Schema): Command =>
  (state, dispatch) => {
    dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hardBreak!.create()).scrollIntoView());
    return true;
  };

/** VS Code-style Mod+Enter / Mod+Shift+Enter: insert an empty paragraph below or above without splitting the current line. */
const insertParagraphAround =
  (schema: Schema, where: 'below' | 'above'): Command =>
  (state, dispatch) => {
    const paragraph = schema.nodes.paragraph;
    if (!paragraph) return false;
    const { $from } = state.selection;
    if ($from.depth < 1) return false;
    const pos = where === 'below' ? $from.after($from.depth) : $from.before($from.depth);
    const parent = $from.node($from.depth - 1);
    const index = $from.index($from.depth - 1) + (where === 'below' ? 1 : 0);
    if (!parent.canReplaceWith(index, index, paragraph)) return false;
    if (dispatch) {
      const tr = state.tr.insert(pos, paragraph.create());
      tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView();
      dispatch(tr);
    }
    return true;
  };

export function markdownKeymaps(schema: Schema): Plugin[] {
  const m = schema.marks;
  const n = schema.nodes;
  return [
    tableKeymap(schema),
    keymap({
      'Mod-z': undo,
      'Mod-y': redo,
      'Shift-Mod-z': redo,
      'Mod-b': toggleMark(m.bold!),
      'Mod-i': toggleMark(m.italic!),
      'Mod-Shift-x': toggleMark(m.strike!),
      'Mod-`': toggleMark(m.code!),
      'Mod-Enter': chainCommands(toggleChecked, exitCode, insertParagraphAround(schema, 'below')),
      'Mod-Shift-Enter': insertParagraphAround(schema, 'above'),
      'Shift-Enter': chainCommands(exitCode, insertHardBreak(schema)),
      'Mod-Alt-0': setBlockType(n.paragraph!),
      ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((level) => [`Mod-Alt-${level}`, setBlockType(n.heading!, { level })])),
      'Mod-Shift-.': wrapIn(n.blockquote!),
    }),
    keymap({
      Enter: splitItem(schema),
      Tab: sinkListItem(n.listItem!),
      'Shift-Tab': liftListItem(n.listItem!),
    }),
    keymap(baseKeymap),
  ];
}

export function textKeymaps(): Plugin[] {
  return [keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo }), keymap(baseKeymap)];
}

/** Whether the selection is inside a node of this type. */
export function insideNode(state: EditorState, name: string): PmNode | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === name) return $from.node(d);
  return null;
}
