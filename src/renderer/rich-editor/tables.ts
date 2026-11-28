import { keymap } from 'prosemirror-keymap';
import type { Node as PmNode, ResolvedPos, Schema } from 'prosemirror-model';
import { type Command, type Plugin, TextSelection } from 'prosemirror-state';

/**
 * Block: rich-editor. Table editing for GFM tables, whose cells hold inline
 * content only (Phase 4 decision 9): Tab and Shift+Tab move between cells
 * (Tab in the last cell adds a row), and commands add and delete rows and
 * columns. The first row is the header row and stays one.
 */
interface CellAt {
  table: PmNode;
  tablePos: number;
  row: number;
  col: number;
}

function cellAt($pos: ResolvedPos): CellAt | null {
  for (let d = $pos.depth; d > 2; d--) {
    const cell = $pos.node(d);
    if (cell.type.name !== 'tableCell' && cell.type.name !== 'tableHeader') continue;
    const table = $pos.node(d - 2);
    if (table.type.name !== 'table') return null;
    return { table, tablePos: $pos.before(d - 2), row: $pos.index(d - 2), col: $pos.index(d - 1) };
  }
  return null;
}

/** Position inside the start of cell (row, col) of the table at `tablePos`. */
function cellStart(table: PmNode, tablePos: number, row: number, col: number): number {
  let pos = tablePos + 1;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  pos += 1;
  const tr = table.child(row);
  for (let c = 0; c < col; c++) pos += tr.child(c).nodeSize;
  return pos + 1;
}

const columns = (table: PmNode) => table.child(0).childCount;

function emptyRow(schema: Schema, width: number, header: boolean): PmNode {
  const type = header ? schema.nodes.tableHeader! : schema.nodes.tableCell!;
  return schema.nodes.tableRow!.create(null, Array.from({ length: width }, () => type.create()));
}

function moveCell(dir: 1 | -1): Command {
  return (state, dispatch) => {
    const at = cellAt(state.selection.$head);
    if (!at) return false;
    const width = columns(at.table);
    let row = at.row;
    let col = at.col + dir;
    if (col >= width) {
      col = 0;
      row++;
    } else if (col < 0) {
      col = width - 1;
      row--;
    }
    if (row < 0) return true;
    if (!dispatch) return true;
    const tr = state.tr;
    let table = at.table;
    if (row >= table.childCount) {
      tr.insert(at.tablePos + table.nodeSize - 1, emptyRow(state.schema, width, false));
      table = tr.doc.nodeAt(at.tablePos)!;
    }
    const start = cellStart(table, at.tablePos, row, col);
    const end = start + table.child(row).child(col).content.size;
    dispatch(tr.setSelection(TextSelection.create(tr.doc, start, end)).scrollIntoView());
    return true;
  };
}

/** Rebuilds the table with `f` applied to its rows (arrays of cells), keeping the cursor in the same table. */
function rebuild(f: (rows: PmNode[][], at: CellAt) => { rows: PmNode[][]; align?: unknown[]; row: number; col: number } | null): Command {
  return (state, dispatch) => {
    const at = cellAt(state.selection.$head);
    if (!at) return false;
    const rows: PmNode[][] = [];
    at.table.forEach((r) => {
      const cells: PmNode[] = [];
      r.forEach((c) => cells.push(c));
      rows.push(cells);
    });
    const next = f(rows, at);
    if (!next) return false;
    if (!dispatch) return true;
    const { tableRow } = state.schema.nodes;
    const attrs = next.align ? { ...at.table.attrs, align: next.align } : at.table.attrs;
    const table = at.table.type.create(
      attrs,
      next.rows.map((cells) => tableRow!.create(null, cells)),
    );
    const tr = state.tr.replaceWith(at.tablePos, at.tablePos + at.table.nodeSize, table);
    const row = Math.min(next.row, table.childCount - 1);
    const col = Math.min(next.col, columns(table) - 1);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, cellStart(table, at.tablePos, row, col))).scrollIntoView());
    return true;
  };
}

function cellOf(schema: Schema, header: boolean): PmNode {
  return (header ? schema.nodes.tableHeader! : schema.nodes.tableCell!).create();
}

export function addRow(after: boolean): Command {
  return (state, dispatch) =>
    rebuild((rows, at) => {
      // A row above the header would become the header; insert below it instead.
      const at2 = after || at.row === 0 ? at.row + 1 : at.row;
      const width = rows[0]!.length;
      rows.splice(at2, 0, Array.from({ length: width }, () => cellOf(state.schema, false)));
      return { rows, row: at2, col: at.col };
    })(state, dispatch);
}

export const deleteRow: Command = (state, dispatch) =>
  rebuild((rows, at) => {
    if (at.row === 0 || rows.length < 3) return null;
    rows.splice(at.row, 1);
    return { rows, row: at.row - 1, col: at.col };
  })(state, dispatch);

export function addColumn(after: boolean): Command {
  return (state, dispatch) =>
    rebuild((rows, at) => {
      const col = after ? at.col + 1 : at.col;
      rows.forEach((cells, i) => cells.splice(col, 0, cellOf(state.schema, i === 0)));
      const align = [...((at.table.attrs.align as unknown[]) ?? [])];
      if (align.length >= col) align.splice(col, 0, null);
      return { rows, align, row: at.row, col };
    })(state, dispatch);
}

export const deleteColumn: Command = (state, dispatch) =>
  rebuild((rows, at) => {
    if (rows[0]!.length < 2) return null;
    rows.forEach((cells) => cells.splice(at.col, 1));
    const align = [...((at.table.attrs.align as unknown[]) ?? [])];
    align.splice(at.col, 1);
    return { rows, align, row: at.row, col: at.col };
  })(state, dispatch);

/** A two-column table with a header row, after the current block. */
export const insertTable: Command = (state, dispatch) => {
  const { table } = state.schema.nodes;
  if (!table || cellAt(state.selection.$head)) return false;
  const { $from } = state.selection;
  if ($from.depth < 1) return false;
  if (!dispatch) return true;
  const node = table.create({ align: [null, null] }, [emptyRow(state.schema, 2, true), emptyRow(state.schema, 2, false)]);
  const pos = $from.after(1);
  const tr = state.tr.insert(pos, node);
  dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 3)).scrollIntoView());
  return true;
};

export const inTable: Command = (state) => cellAt(state.selection.$head) !== null;

/** Enter in a cell goes to the cell below, adding a row at the bottom: a GFM cell holds one line. */
const moveDown: Command = (state, dispatch) => {
  const at = cellAt(state.selection.$head);
  if (!at) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  let table = at.table;
  if (at.row + 1 >= table.childCount) {
    tr.insert(at.tablePos + table.nodeSize - 1, emptyRow(state.schema, columns(table), false));
    table = tr.doc.nodeAt(at.tablePos)!;
  }
  dispatch(tr.setSelection(TextSelection.create(tr.doc, cellStart(table, at.tablePos, at.row + 1, at.col))).scrollIntoView());
  return true;
};

export function tableKeymap(_schema: Schema): Plugin {
  return keymap({ Tab: moveCell(1), 'Shift-Tab': moveCell(-1), Enter: moveDown, 'Shift-Enter': inTable, 'Mod-Enter': inTable });
}
