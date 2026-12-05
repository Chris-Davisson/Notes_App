import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState, type Line, type StateCommand, type TransactionSpec } from '@codemirror/state';

/**
 * Block: markdown-view. GFM table commands as text edits (Phase 8 decision
 * 9): insert a table, add and delete rows and columns, Tab and Shift+Tab
 * between cells. Only the lines a command changes are written; adding or
 * deleting a column changes every row, nothing else does.
 */

interface Row {
  line: Line;
  indent: string;
  lead: boolean;
  trail: boolean;
  /** Raw cell text between the pipes, spaces included. */
  cells: string[];
  /** Offset of each cell in the line. */
  starts: number[];
}

interface Table {
  rows: Row[];
  /** Index of the caret's row and column. */
  row: number;
  col: number;
}

const DELIMITER_CELL = /^\s*:?-+:?\s*$/;
const PARSE_BUDGET_MS = 50;

export function splitRow(line: Line): Row {
  const text = line.text;
  const indent = /^\s*/.exec(text)![0];
  const pipes: number[] = [];
  for (let i = indent.length; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '|') pipes.push(i);
  }
  const end = text.replace(/\s+$/, '').length;
  const lead = pipes[0] === indent.length;
  const trail = pipes.length > (lead ? 1 : 0) && pipes[pipes.length - 1] === end - 1;
  const bounds = [lead ? indent.length + 1 : indent.length];
  const inner = pipes.filter((p) => !(lead && p === indent.length) && !(trail && p === end - 1));
  for (const p of inner) bounds.push(p + 1);
  const cells: string[] = [];
  const starts: number[] = [];
  bounds.forEach((start, i) => {
    const stop = i + 1 < bounds.length ? bounds[i + 1]! - 1 : trail ? end - 1 : text.length;
    starts.push(start);
    cells.push(text.slice(start, stop));
  });
  return { line, indent, lead, trail, cells, starts };
}

const joinRow = (r: Pick<Row, 'indent' | 'lead' | 'trail'>, cells: readonly string[]) => `${r.indent}${r.lead ? '|' : ''}${cells.join('|')}${r.trail ? '|' : ''}`;

/** The GFM table around `pos`, read from the syntax tree. */
export function tableAt(state: EditorState, pos: number): Table | null {
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, pos + 1), PARSE_BUDGET_MS) ?? syntaxTree(state);
  for (let node: { name: string; from: number; to: number; parent: unknown } | null = tree.resolveInner(pos, -1); node; node = node.parent as typeof node) {
    if (node.name !== 'Table') continue;
    const first = state.doc.lineAt(node.from).number;
    const last = state.doc.lineAt(node.to).number;
    const rows: Row[] = [];
    for (let n = first; n <= last; n++) rows.push(splitRow(state.doc.line(n)));
    const here = state.doc.lineAt(pos).number - first;
    const row = rows[here];
    if (!row) return null;
    const offset = pos - row.line.from;
    let col = 0;
    row.starts.forEach((s, i) => {
      if (offset >= s) col = i;
    });
    return { rows, row: here, col };
  }
  return null;
}

const isDelimiter = (r: Row) => r.cells.length > 0 && r.cells.every((c) => DELIMITER_CELL.test(c));

/** Where the caret goes in a cell: after its leading space, or inside an empty cell. */
function cellCaret(r: Row, col: number): number {
  const cell = r.cells[col] ?? '';
  const lead = /^\s*/.exec(cell)![0].length;
  return r.line.from + r.starts[col]! + (lead === cell.length ? Math.min(1, cell.length) : lead);
}

const blankLike = (cell: string) => ' '.repeat(Math.max(cell.length, 2));

type TableEdit = (state: EditorState, t: Table) => TransactionSpec | null;

const onTable =
  (edit: TableEdit): StateCommand =>
  ({ state, dispatch }) => {
    const t = tableAt(state, state.selection.main.head);
    const spec = t && edit(state, t);
    if (!spec) return false;
    dispatch(state.update(spec, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };

export function addRow(below: boolean): StateCommand {
  return onTable((state, t) => {
    const header = t.rows[0]!;
    // A row above the header or the delimiter goes under the delimiter instead.
    const anchor = t.row <= 1 ? t.rows[1]! : t.rows[t.row]!;
    const after = t.row <= 1 || below;
    const cells = header.cells.map(blankLike);
    const text = joinRow(header, cells);
    const at = after ? anchor.line.to : anchor.line.from;
    const insert = after ? state.lineBreak + text : text + state.lineBreak;
    const lineFrom = after ? at + state.lineBreak.length : at;
    const caret = lineFrom + header.indent.length + (header.lead ? 1 : 0) + 1;
    return { changes: { from: at, insert }, selection: EditorSelection.cursor(Math.min(caret, lineFrom + text.length)) };
  });
}

/** Offset of cell `index` in a row written from `cells`. */
const cellStart = (r: Pick<Row, 'indent' | 'lead'>, cells: readonly string[], index: number) =>
  r.indent.length + (r.lead ? 1 : 0) + cells.slice(0, index).reduce((sum, c) => sum + c.length + 1, 0);

/** How far the rows before `row` move when every row is rewritten by `changes`. */
const shiftBefore = (changes: readonly { from: number; to: number; insert: string }[], row: number) =>
  changes.slice(0, row).reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);

export function addColumn(right: boolean): StateCommand {
  return onTable((_state, t) => {
    const at = right ? t.col + 1 : t.col;
    const rows = t.rows.map((r, i) => {
      const cells = [...r.cells];
      cells.splice(Math.min(at, cells.length), 0, i === 0 ? ' Column ' : isDelimiter(r) ? ' --- ' : '  ');
      return cells;
    });
    const changes = t.rows.map((r, i) => ({ from: r.line.from, to: r.line.to, insert: joinRow(r, rows[i]!) }));
    const row = t.rows[t.row]!;
    return { changes, selection: EditorSelection.cursor(row.line.from + shiftBefore(changes, t.row) + cellStart(row, rows[t.row]!, at) + 1) };
  });
}

export const deleteRow: StateCommand = onTable((state, t) => {
  if (t.row <= 1) return null;
  const { line } = t.rows[t.row]!;
  return { changes: { from: line.from - state.lineBreak.length, to: line.to }, selection: EditorSelection.cursor(line.from - state.lineBreak.length) };
});

export const deleteColumn: StateCommand = onTable((_state, t) => {
  if (t.rows[0]!.cells.length < 2) return null;
  const rows = t.rows.map((r) => r.cells.filter((_c, i) => i !== t.col));
  const changes = t.rows.map((r, i) => ({ from: r.line.from, to: r.line.to, insert: joinRow(r, rows[i]!) }));
  const row = t.rows[t.row]!;
  const col = Math.min(t.col, rows[t.row]!.length - 1);
  return { changes, selection: EditorSelection.cursor(row.line.from + shiftBefore(changes, t.row) + cellStart(row, rows[t.row]!, col) + 1) };
});

/** Tab: the next cell (skipping the delimiter row); past the last cell, a new row. Shift+Tab: the previous cell. */
export function moveCell(forward: boolean): StateCommand {
  return (target) => {
    const { state, dispatch } = target;
    const t = tableAt(state, state.selection.main.head);
    if (!t) return false;
    const order: [number, number][] = [];
    t.rows.forEach((r, i) => {
      if (!isDelimiter(r)) r.cells.forEach((_c, c) => order.push([i, c]));
    });
    const now = order.findIndex(([r, c]) => r === t.row && c === t.col);
    const next = order[now + (forward ? 1 : -1)];
    if (!next) return forward ? addRow(true)(target) : true;
    dispatch(state.update({ selection: EditorSelection.cursor(cellCaret(t.rows[next[0]]!, next[1])), scrollIntoView: true }));
    return true;
  };
}

/** A two-column table at the caret's line (after it when the line has text), its first header selected. */
export const insertTable: StateCommand = ({ state, dispatch }) => {
  const line = state.doc.lineAt(state.selection.main.head);
  const nl = state.lineBreak;
  const body = ['| Column 1 | Column 2 |', '| --- | --- |', '|  |  |'].join(nl);
  const empty = line.text.trim() === '';
  const insert = empty ? body : `${nl}${nl}${body}`;
  const from = empty ? line.from : line.to;
  const start = from + (empty ? 0 : 2 * nl.length) + 2;
  dispatch(state.update({ changes: { from, to: line.to, insert }, selection: EditorSelection.range(start, start + 'Column 1'.length), scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** Whether the caret is in a table (enables the palette's row and column commands). */
export const inTable = (state: EditorState) => tableAt(state, state.selection.main.head) !== null;
