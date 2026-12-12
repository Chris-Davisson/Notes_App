import { StateField, type Text } from '@codemirror/state';
import { showPanel, type EditorView } from '@codemirror/view';

/** Approximate prose words. Ignore task/list markers, Markdown link destinations
 * and punctuation. Treat a hyphenated word or contraction as a single word. */
export function countWords(text: string): number {
  const prose = text
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/\[\[[^|\]\n]+\|/g, '[[');
  return prose.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu)?.length ?? 0;
}

function lines(doc: Text, start: number, end: number) {
  let total = 0;
  for (const text of doc.iterLines(start, end + 1)) total += countWords(text);
  return total;
}

/** Only revisit lines touched by a transaction, including joins, splits and
 * multi-cursor edits. Moving the caret alone never recounts the document. */
export const wordCount = StateField.define<number>({
  create: ({ doc }) => lines(doc, 1, doc.lines),
  update(total, tr) {
    if (!tr.docChanged) return total;
    const before = tr.startState.doc;
    const after = tr.newDoc;
    let oldEnd = 0;
    let newEnd = 0;
    tr.changes.iterChangedRanges((a, b, c, d) => {
      const oldStart = Math.max(oldEnd + 1, before.lineAt(a).number);
      const newStart = Math.max(newEnd + 1, after.lineAt(c).number);
      oldEnd = before.lineAt(b).number;
      newEnd = after.lineAt(d).number;
      if (oldStart <= oldEnd) total -= lines(before, oldStart, oldEnd);
      if (newStart <= newEnd) total += lines(after, newStart, newEnd);
    });
    return total;
  },
});

const number = new Intl.NumberFormat();
const words = (n: number) => number.format(n) + (n === 1 ? ' word' : ' words');

export const writingPanel = showPanel.of((view: EditorView) => {
  const dom = document.createElement('div');
  dom.className = 'writing-status';
  dom.dataset.testid = 'writing-status';
  const size = document.createElement('span');
  const cursor = document.createElement('span');
  dom.append(size, cursor);
  const render = () => {
    const { state } = view;
    const { head } = state.selection.main;
    const total = state.field(wordCount);
    const selected = state.selection.ranges.filter((r) => !r.empty);
    if (selected.length) {
      const count = selected.reduce((n, r) => n + countWords(state.doc.sliceString(r.from, r.to)), 0);
      size.textContent = words(count) + ' selected';
      size.title = words(total) + ' in this note';
    } else {
      size.textContent = words(total);
      size.title = 'Estimated word count';
    }
    const line = state.doc.lineAt(head);
    cursor.textContent = 'Ln ' + number.format(line.number) + ', Col ' + number.format(head - line.from + 1);
    dom.title = cursor.textContent;
  };
  render();
  return {
    dom,
    update(update) {
      if (update.docChanged || update.selectionSet) render();
    },
  };
});
