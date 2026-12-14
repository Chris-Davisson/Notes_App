import { StateField, type Text } from '@codemirror/state';
import { showPanel, type EditorView } from '@codemirror/view';

import { countWords } from '../view-renderers/count-words';
import { writingStatus } from '../view-renderers/writing-status';
import type { ThemeEngine } from '../theme-engine';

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

export const writingPanel = (engine: ThemeEngine | null) => showPanel.of((view: EditorView) => {
  const dom = document.createElement('div');
  const status = writingStatus(dom, engine, () => {
    const { state } = view;
    const selected = state.selection.ranges.filter((r) => !r.empty);
    return selected.length ? selected.map((r) => state.sliceDoc(r.from, r.to)) : [state.sliceDoc()];
  });
  const render = (changed: boolean) => {
    const { state } = view;
    const { head } = state.selection.main;
    const selected = state.selection.ranges.filter((r) => !r.empty);
    const count = selected.length ? selected.reduce((n, r) => n + countWords(state.doc.sliceString(r.from, r.to)), 0) : null;
    const line = state.doc.lineAt(head);
    status.render(state.field(wordCount), count, line.number, head - line.from + 1, changed);
  };
  render(true);
  return {
    dom,
    destroy: status.destroy,
    update(update) {
      if (update.docChanged || update.selectionSet) render(update.docChanged);
    },
  };
});
