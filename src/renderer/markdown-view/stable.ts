import { EditorSelection, StateField, findClusterBreak, EditorState, type Line } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { previewSpecs, promptLiterals, toDecorations } from './preview';
import { promptParser } from './prompt-tags';
import { source } from './exact';

const links = { link: () => 'none' as const, wiki: () => 'resolved' as const, image: () => null };
function build(state: EditorState) {
  // A complete parse keeps markers from flashing when scrolling beyond a
  // background parser's initial viewport. Reuse the result for copy and navigation.
  const tree = promptParser.parse(state.doc.toString());
  const specs = previewSpecs({ state, focused: false, stable: tree, links });
  const hidden = specs
    .filter((s) => s.type === 'hide' || s.type === 'bullet' || s.type === 'checkbox')
    .sort((a, b) => a.from - b.from);
  return { tree, decorations: toDecorations(specs), atoms: toDecorations(hidden), hidden };
}
const preview = StateField.define({
  create: build,
  update: (old, tr) => (tr.docChanged ? build(tr.state) : old),
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(f).atoms),
  ],
});

/** The quote, list, task and heading marks a line opens with, each including the blank after it. */
function blockMarks(state: EditorState, line: Line) {
  const marks: { from: number; to: number; ordered: boolean }[] = [];
  let end = line.from;
  state.field(preview).tree.iterate({
    from: line.from,
    to: line.to,
    enter: ({ name, from, to, node }) => {
      if (!/^(?:QuoteMark|ListMark|TaskMarker|HeaderMark)$/.test(name)) return;
      if (from < end || to > line.to || state.doc.sliceString(end, from).trim()) return;
      // A setext underline is a HeaderMark too, but it does not open its heading.
      if (name === 'HeaderMark' && from !== node.parent?.from) return;
      end = /[ \t]/.test(state.doc.sliceString(to, to + 1)) ? to + 1 : to;
      const item = name === 'TaskMarker' ? marks.pop() : undefined;
      marks.push({ from: item?.from ?? from, to: end, ordered: name === 'ListMark' && node.parent?.parent?.name === 'OrderedList' });
    },
  });
  return marks;
}

// Backspace at the start of a formatted line removes its innermost mark. Joining
// it to the line above would leave the mark as literal text in the middle of a line.
function unformat(view: EditorView) {
  const { state } = view;
  const { head, empty } = state.selection.main;
  if (!empty) return false;
  // A list number is visible, so the caret can also sit before or inside it.
  const mark = blockMarks(state, state.doc.lineAt(head))
    .reverse()
    .find((m) => (m.ordered ? head === m.to : head <= m.to));
  if (!mark) return false;
  view.dispatch({
    changes: { from: mark.from, to: mark.to },
    selection: { anchor: mark.from },
    userEvent: 'delete.backward',
    scrollIntoView: true,
  });
  return true;
}

function step(view: EditorView, right: boolean, extend: boolean, remove: boolean) {
  const { state } = view;
  const { head, anchor, empty } = state.selection.main;
  if (!empty && !extend) {
    if (!remove) return false;
    const { from, to } = selectedRange(state);
    view.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: 'delete.selection', scrollIntoView: true });
    return true;
  }
  const hidden = state.field(preview).hidden;
  let pos = head;
  for (const r of right ? hidden : [...hidden].reverse()) {
    if (right ? r.from <= pos && pos < r.to : r.from < pos && pos <= r.to) pos = right ? r.to : r.from;
  }
  if (pos === head && !remove) return false;
  const l = state.doc.lineAt(pos);
  let next = l.from + findClusterBreak(l.text, pos - l.from, right);
  if (next === pos) next += right ? 1 : -1;
  if (next < 0 || next > state.doc.length) return pos !== head;
  if (remove) {
    let from = Math.min(pos, next),
      to = Math.max(pos, next);
    // Remove both marks when deleting the last visible character.
    for (const pair of spans(state)) {
      if (pair.start === from && pair.end === to) {
        from = pair.from;
        to = pair.to;
      }
    }
    // Joining the next line onto this text drops the marks that opened it.
    if (right && next > l.to && l.text.trim()) to = blockMarks(state, state.doc.lineAt(next)).at(-1)?.to ?? to;
    view.dispatch({
      changes: { from, to },
      selection: { anchor: from },
      userEvent: right ? 'delete.forward' : 'delete.backward',
      scrollIntoView: true,
    });
  } else
    view.dispatch({
      selection: extend ? EditorSelection.range(anchor, next) : EditorSelection.cursor(next),
      userEvent: 'select',
      scrollIntoView: true,
    });
  return true;
}

// Selection endpoints next to a hidden mark can be on either side of it.
// Replace the visible text inside paired marks, leaving both ends intact.
const replaceSelection = EditorState.transactionFilter.of((tr) => {
  const state = tr.startState;
  const range = state.selection.main;
  if (
    range.empty ||
    (range.from === 0 && range.to === state.doc.length) ||
    !tr.docChanged ||
    !tr.isUserEvent('input') ||
    tr.isUserEvent('input.restore') ||
    tr.isUserEvent('input.type.compose')
  )
    return tr;
  let { from, to } = range;
  for (const p of spans(state)) {
    if (from >= p.from && from < p.start && to <= p.to) from = p.start;
    if (to > p.end && to <= p.to && from >= p.from) to = p.end;
  }
  if ((from === range.from && to === range.to) || to < from) return tr;
  let replacement;
  tr.changes.iterChanges((a, b, _c, _d, insert) => {
    if (a === range.from && b === range.to)
      replacement = {
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        effects: tr.effects,
        userEvent: tr.isUserEvent('input.paste') ? 'input.paste' : 'input.type',
        scrollIntoView: true,
      };
  });
  return replacement ?? tr;
});
export const stablePreview = [
  preview,
  replaceSelection,
  keymap.of([
    ...[false, true].map((right) => ({
      key: right ? 'ArrowRight' : 'ArrowLeft',
      run: (v: EditorView) => step(v, right, false, false),
      shift: (v: EditorView) => step(v, right, true, false),
    })),
    { key: 'Backspace', run: (v) => unformat(v) || step(v, false, false, true) },
    { key: 'Mod-Backspace', run: unformat },
    { mac: 'Alt-Backspace', run: unformat },
    { key: 'Delete', run: (v) => step(v, true, false, true) },
  ]),
];

function spans(state: EditorState) {
  const hidden = state.field(preview).hidden;
  const starts = new Map(hidden.map((r) => [r.from, r.to]));
  const ends = new Map(hidden.map((r) => [r.to, r.from]));
  const result: { from: number; to: number; start: number; end: number }[] = [];
  state.field(preview).tree.iterate({
    enter: () => {},
    leave: ({ name, from, to }) => {
      if (!['StrongEmphasis', 'Emphasis', 'Strikethrough', 'InlineCode', 'Link', 'WikiLink', 'Autolink', 'FencedCode'].includes(name))
        return;
      const start = starts.get(from),
        end = ends.get(to);
      if (start !== undefined && end !== undefined && start < end) result.push({ from, to, start, end });
    },
  });
  return result;
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const tags: Record<string, string> = {
  StrongEmphasis: 'strong',
  Emphasis: 'em',
  Strikethrough: 'del',
  InlineCode: 'code',
  BulletList: 'ul',
  OrderedList: 'ol',
  ListItem: 'li',
  Blockquote: 'blockquote',
  Paragraph: 'p',
  CodeBlock: 'pre',
  FencedCode: 'pre',
};

function selectedRange(state: EditorState) {
  let { from, to } = state.selection.main;
  const stable = state.field(preview, false);
  if (stable) {
    for (const p of spans(state)) {
      if (from <= p.start && to >= p.end) {
        from = Math.min(from, p.from);
        to = Math.max(to, p.to);
      } else {
        if (from >= p.from && from < p.start) from = p.start;
        if (to > p.end && to <= p.to) to = p.end;
      }
    }
    for (const r of [...stable.hidden].reverse()) {
      if (r.to === from && r.from === state.doc.lineAt(from).from && to >= state.doc.lineAt(from).to) from = r.from;
    }
  }
  return { from, to };
}

export function passage(state: EditorState) {
  const range = selectedRange(state);
  const stable = state.field(preview, false);
  const plain = source(state, range.from, range.to);
  // Parse Source selections independently so the fragment cannot include
  // unselected source or destinations from outside the selection.
  const tree = stable ? stable.tree : promptParser.parse(plain);
  const text = stable ? state.doc.toString() : plain;
  // Offsets into `text`. Callers edit the document, so they get `range` instead.
  const { from, to } = stable ? range : { from: 0, to: plain.length };
  const isLiteral = promptLiterals(text);
  function render(n: SyntaxNode): string {
    if (n.to <= from || n.from >= to) return '';
    const name = n.name;
    const literal = () => escape(text.slice(Math.max(n.from, from), Math.min(n.to, to)));
    if (isLiteral(n.from, n.to) || (name === 'FencedCode' && n.getChildren('CodeMark').length < 2)) return literal();
    if (/^(HeaderMark|ListMark|QuoteMark|CodeMark|CodeInfo|EmphasisMark|StrikethroughMark|LinkMark|LinkTitle|LinkLabel)$/.test(name))
      return '';
    if (name === 'URL' && n.parent?.name === 'Link') return '';
    if (name === 'Image' || name === 'HTMLTag' || name === 'HTMLBlock' || name === 'CodeText') return literal();
    let at = n.from,
      inner = '';
    const gap = (end: number) => escape(text.slice(Math.max(from, at), Math.min(to, end)));
    for (let c = n.firstChild; c; c = c.nextSibling) {
      inner += gap(c.from) + render(c);
      at = c.to;
    }
    inner += gap(n.to);
    if (name === 'Link') {
      const url = n.getChild('URL');
      const href = url ? text.slice(url.from, url.to) : '';
      if (/^https?:\/\//i.test(href)) return '<a href="' + escape(href) + '">' + inner + '</a>';
    }
    const tag = tags[name] ?? (/Heading[1-6]$/.test(name) ? 'h' + name.at(-1) : '');
    return tag ? '<' + tag + '>' + inner + '</' + tag + '>' : inner;
  }
  return { plain, html: render(tree.topNode), ...range };
}
