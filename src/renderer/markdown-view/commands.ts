import { EditorSelection, type EditorState, type StateCommand, type TransactionSpec } from '@codemirror/state';

/**
 * Block: markdown-view. Editing commands as text edits (Phase 8 decision 8):
 * the same keys as the rich editor (Phase 4 decision 8), writing the Markdown
 * they stand for. Pure over `EditorState`, so they test without a view.
 */

const run = (fn: (state: EditorState) => TransactionSpec | null): StateCommand =>
  ({ state, dispatch }) => {
    const spec = fn(state);
    if (!spec) return false;
    dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };

/** Wraps each selection in `marker` (`**`, `*`, `~~`, `` ` ``), or unwraps it when it is already wrapped; an empty selection gets a pair with the caret inside. */
export function toggleWrap(marker: string): StateCommand {
  return run((state) =>
    state.changeByRange((range) => {
      const n = marker.length;
      const before = state.sliceDoc(range.from - n, range.from);
      const after = state.sliceDoc(range.to, range.to + n);
      if (before === marker && after === marker) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.anchor - n, range.head - n),
        };
      }
      const inner = state.sliceDoc(range.from, range.to);
      if (inner.length >= 2 * n && inner.startsWith(marker) && inner.endsWith(marker)) {
        return { changes: { from: range.from, to: range.to, insert: inner.slice(n, -n) }, range: EditorSelection.range(range.from, range.to - 2 * n) };
      }
      return {
        changes: [
          { from: range.from, insert: marker },
          { from: range.to, insert: marker },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      };
    }),
  );
}

/** Lines the selection covers, once each, in order. */
function selectedLines(state: EditorState) {
  const seen = new Set<number>();
  const lines = [];
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number, last = state.doc.lineAt(r.to).number; n <= last; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      lines.push(state.doc.line(n));
    }
  }
  return lines;
}

const HEADING_PREFIX = /^(\s{0,3})#{1,6}(?:[ \t]+|$)/;

/** Mod+Alt+1–6 makes each selected line that heading; Mod+Alt+0 makes it plain text. */
export function setHeading(level: number): StateCommand {
  return run((state) => {
    const changes = selectedLines(state).map((line) => {
      const m = HEADING_PREFIX.exec(line.text);
      const indent = m ? m[1]!.length : 0;
      return { from: line.from + indent, to: line.from + (m ? m[0].length : 0), insert: level > 0 ? `${'#'.repeat(level)} ` : '' };
    });
    return { changes };
  });
}

const QUOTE_PREFIX = /^(\s{0,3})>[ \t]?/;

/** Quotes the selected lines, or unquotes them when every one is quoted. */
export const toggleQuote: StateCommand = run((state) => {
  const lines = selectedLines(state);
  const quoted = lines.every((l) => QUOTE_PREFIX.test(l.text));
  return {
    changes: lines.map((line) => {
      if (!quoted) return { from: line.from, insert: '> ' };
      const m = QUOTE_PREFIX.exec(line.text)!;
      return { from: line.from + m[1]!.length, to: line.from + m[0].length };
    }),
  };
});

const TASK = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/;
const ITEM = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)/;

/** Mod+Enter: ticks or unticks a checklist item; turns a list item or a plain line into one. */
export const toggleChecked: StateCommand = run((state) => {
  const changes = selectedLines(state).map((line) => {
    const task = TASK.exec(line.text);
    if (task) {
      const at = line.from + task[1]!.length + 1;
      return { from: at, to: at + 1, insert: task[2] === ' ' ? 'x' : ' ' };
    }
    const item = ITEM.exec(line.text);
    if (item) return { from: line.from + item[1]!.length, insert: '[ ] ' };
    const indent = /^\s*/.exec(line.text)![0].length;
    return { from: line.from + indent, insert: '- [ ] ' };
  });
  return { changes };
});

