import { syntaxTree } from '@codemirror/language';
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

/** Keep a selection intact and add the reference and definition in one undo step. */
export function insertFootnote(note: string): StateCommand {
  return run(({ doc, selection, lineBreak }) => {
    const used = new Set(doc.toString().match(/\[\^\d+\]/g));
    let number = 1;
    while (used.has(`[^${number}]`)) number++;
    const marker = `[^${number}]`;
    const from = selection.main.to;
    const gap = doc.line(doc.lines).length || from === doc.length ? lineBreak.repeat(2) : lineBreak;
    const definition = gap + marker + ': ' + note + lineBreak;
    return {
      changes: [{ from, insert: marker }, { from: doc.length, insert: definition }],
      selection: EditorSelection.cursor(from + marker.length),
    };
  });
}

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


/** Align a numbered child with its parent's content, including wide markers like "10. ". */
export function changeListDepth(outdent: boolean): StateCommand {
  return run((state) => {
    const { main, ranges } = state.selection;
    if (!main.empty || ranges.length !== 1 || state.readOnly) return null;
    const line = state.doc.lineAt(main.head);
    const prefix = /^[ >\t]*(?=\d{1,9}[.)][ \t])/.exec(line.text)?.[0];
    if (prefix === undefined) return null;
    const mark = syntaxTree(state).resolveInner(line.from + prefix.length + 1);
    const item = mark.parent;
    if (mark.name !== 'ListMark' || item?.parent?.name !== 'OrderedList' || item.to > line.to) return null;

    let parent = outdent ? item.parent.parent : item.prevSibling;
    while (!outdent && parent?.name === 'QuoteMark') parent = parent.prevSibling;
    if (parent?.name !== 'ListItem' || parent.parent?.name !== 'OrderedList') return null;
    const parentLine = state.doc.lineAt(parent.from);
    const match = /^([ >\t]*)(\d{1,9})([.)])([ \t]+)/.exec(parentLine.text);
    if (!match) return null;
    let indent = match[1]!;
    let number = Number(match[2]) + 1;
    let delimiter = match[3]!;
    if (!outdent) {
      indent += ' '.repeat(match[2]!.length + 1) + match[4]!;
      number = 1;
      delimiter = state.sliceDoc(mark.to - 1, mark.to);
      const last = parent.lastChild;
      const child = last?.name === 'OrderedList' ? last.lastChild?.getChild('ListMark') : null;
      if (child) {
        number = parseInt(state.sliceDoc(child.from, child.to), 10) + 1;
        delimiter = state.sliceDoc(child.to - 1, child.to);
      }
    }

    const changes = [{ from: line.from, to: mark.to, insert: indent + number + delimiter }];
    // Keep consecutive outer items in sequence, leaving custom numbering alone.
    let expected = outdent ? number : parseInt(state.sliceDoc(mark.from, mark.to), 10) + 1;
    for (let next = (outdent ? parent : item).nextSibling; next; next = next.nextSibling) {
      if (next.name === 'QuoteMark') continue;
      const sibling = next.getChild('ListMark');
      if (!sibling || Number(state.sliceDoc(sibling.from, sibling.to - 1)) !== expected) break;
      changes.push({ from: sibling.from, to: sibling.to - 1, insert: String(expected + (outdent ? 1 : -1)) });
      expected++;
    }
    return { changes };
  });
}

const LIST_MARK = /^(\s*)(?:([-*+])|(\d{1,9})[.)])[ \t]+(\[[ xX]\][ \t]+)?/;

/** The list kind of a line: a checklist item, a bullet or a number. */
export function listKindOf(text: string): 'bullet' | 'ordered' | 'check' | null {
  const m = LIST_MARK.exec(text);
  if (!m) return null;
  return m[4] ? 'check' : m[2] ? 'bullet' : 'ordered';
}

/** Makes the selected lines a bulleted, numbered or checklist list, or plain lines again when every one already is that kind. */
export function toggleList(kind: 'bullet' | 'ordered' | 'check'): StateCommand {
  return run((state) => {
    const lines = selectedLines(state).filter((l, i, all) => all.length === 1 || l.text.trim() !== '' || i === 0);
    const off = lines.every((l) => listKindOf(l.text) === kind);
    let n = 0;
    const changes = lines.map((line) => {
      const m = LIST_MARK.exec(line.text);
      const indent = m ? m[1]!.length : /^\s*/.exec(line.text)![0].length;
      const to = line.from + (m ? m[0].length : indent);
      n++;
      const insert = off ? '' : kind === 'bullet' ? '- ' : kind === 'ordered' ? `${n}. ` : '- [ ] ';
      return { from: line.from + indent, to, insert };
    });
    return { changes };
  });
}

/** A horizontal line below the caret's line (on it when the line is empty), with a blank line on each side. */
export const insertRule: StateCommand = run((state) => {
  const line = state.doc.lineAt(state.selection.main.head);
  const nl = state.lineBreak;
  const empty = line.text.trim() === '';
  const insert = empty ? `---${nl}` : `${nl}${nl}---${nl}`;
  const end = (empty ? line.from : line.to) + state.toText(insert).length;
  return { changes: { from: empty ? line.from : line.to, to: line.to, insert }, selection: EditorSelection.cursor(end) };
});

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** Wraps the selected lines in a code fence, or removes the fence around the caret. */
export const toggleCodeBlock: StateCommand = run((state) => {
  const doc = state.doc;
  const head = doc.lineAt(state.selection.main.head);
  // Inside a fence: find its opening and closing lines.
  let open = -1;
  for (let n = head.number; n >= 1; n--) {
    if (FENCE.test(doc.line(n).text)) {
      // Count fences above to tell an opening from a closing one.
      let count = 0;
      for (let k = 1; k <= n; k++) if (FENCE.test(doc.line(k).text)) count++;
      if (count % 2 === 1) open = n;
      break;
    }
  }
  if (open > 0) {
    let close = -1;
    for (let n = open + 1; n <= doc.lines; n++) if (FENCE.test(doc.line(n).text)) {
      close = n;
      break;
    }
    if (close > 0 && head.number <= close) {
      const o = doc.line(open);
      const c = doc.line(close);
      return {
        changes: [
          { from: o.from, to: Math.min(o.to + 1, doc.length) },
          { from: c.number === doc.lines ? Math.max(c.from - 1, 0) : c.from, to: c.number === doc.lines ? c.to : c.to + 1 },
        ],
      };
    }
  }
  const lines = selectedLines(state);
  const nl = state.lineBreak;
  const first = lines[0]!;
  const last = lines[lines.length - 1]!;
  return {
    changes: [
      { from: first.from, insert: `\`\`\`${nl}` },
      { from: last.to, insert: `${nl}\`\`\`` },
    ],
  };
});

/** `[selection](url)`, or the address as its own text when nothing is selected; an empty address removes the link around the caret. */
export function setLink(url: string): StateCommand {
  return run((state) => {
    const range = state.selection.main;
    const line = state.doc.lineAt(range.head);
    const offset = range.head - line.from;
    for (const m of line.text.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)) {
      const from = m.index;
      const to = from + m[0].length;
      if (offset >= from && offset <= to) {
        // The caret is in a link: change its address, or unlink it.
        if (!url) return { changes: { from: line.from + from, to: line.from + to, insert: m[1]! } };
        const at = line.from + from + m[1]!.length + 3;
        return { changes: { from: at, to: at + m[2]!.length, insert: url } };
      }
    }
    if (!url) return null;
    const text = state.sliceDoc(range.from, range.to) || url;
    const insert = `[${text}](${url})`;
    return { changes: { from: range.from, to: range.to, insert }, selection: EditorSelection.cursor(range.from + state.toText(insert).length) };
  });
}
