import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';
import { EMPTY_FORMAT, type FormatAdapter, type FormatState, type MarkKind } from '../view-renderers/FormatToolbar';
import { insertFootnote, listKindOf, setHeading, setLink, toggleCodeBlock, toggleList, toggleQuote, toggleWrap, insertRule } from './commands';
import { frontmatterEnd } from './syntax';
import type { MarkdownSurface } from './surface';
import { insertTable } from './tables';

const WRAP: Record<MarkKind, string> = { bold: '**', italic: '*', strike: '~~', code: '`' };
const MARK_NODE: Record<string, MarkKind> = { StrongEmphasis: 'bold', Emphasis: 'italic', Strikethrough: 'strike', InlineCode: 'code' };

/** What the formatting bar shows for the caret in a Markdown editor: read from the line's text and the syntax tree. */
export function markdownFormat(view: EditorView): FormatState {
  const { state } = view;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const marks = { bold: false, italic: false, strike: false, code: false };
  let link = false;
  let block: FormatState['block'] = 'paragraph';
  for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(head, -1); node; node = node.parent) {
    const mark = MARK_NODE[node.name];
    if (mark) marks[mark] = true;
    if (node.name === 'Link') link = true;
    if (node.name === 'FencedCode') block = 'code';
  }
  const heading = /^\s{0,3}(#{1,6})(?:[ \t]|$)/.exec(line.text);
  if (heading && block !== 'code') block = `h${heading[1]!.length}` as FormatState['block'];
  // Properties and code would show the marker as text.
  const note = block !== 'code' && !marks.code && state.selection.main.to > frontmatterEnd(state.doc);
  return { block, marks, link, list: listKindOf(line.text), quote: /^\s{0,3}>/.test(line.text), note };
}

/** The formatting bar's adapter for one Markdown surface: each action is a text edit. */
export function markdownAdapter(surface: MarkdownSurface, listeners: Set<() => void>): FormatAdapter {
  let cached: FormatState = EMPTY_FORMAT;
  let key = '';
  const exec = (command: (target: EditorView) => boolean) => {
    surface.run(command);
    surface.focus();
  };
  return {
    state: () => {
      if (surface.destroyed) return cached;
      const st = surface.view.state;
      const next = `${st.selection.main.head}:${st.selection.main.anchor}:${st.doc.length}:${st.doc.lineAt(st.selection.main.head).text}`;
      if (next !== key) {
        key = next;
        const fresh = markdownFormat(surface.view);
        if (JSON.stringify(fresh) !== JSON.stringify(cached)) cached = fresh;
      }
      return cached;
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setBlock: (style) => {
      const current = markdownFormat(surface.view).block;
      if (style === 'code' || current === 'code') {
        if (style !== current) exec(toggleCodeBlock);
        if (style === 'code') return;
      }
      exec(setHeading(style === 'paragraph' ? 0 : Number(style.slice(1))));
    },
    toggleMark: (mark) => exec(toggleWrap(WRAP[mark])),
    setLink: (url) => exec(setLink(url)),
    toggleList: (kind) => exec(toggleList(kind)),
    toggleQuote: () => exec(toggleQuote),
    insertRule: () => exec(insertRule),
    insertTable: () => exec(insertTable),
    addNote: (text) => exec(insertFootnote(text)),
    focus: () => surface.focus(),
  };
}
