import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import {
  delimiterForPath,
  parseDelimited,
  parseJsonLinesTable,
  serializeDelimited,
  serializeJsonLinesTable,
} from '../../shared/binary-formats';
import { lengthToken } from '../tokens';
import { useBufferUndoRedo } from './undo-redo';

/**
 * Interactive Spreadsheet Studio over a live FileBuffer (.csv, .tsv, .psv,
 * .jsonl, .ndjson). Supports virtualized scrolling, sorting, filtering,
 * column summary statistics, row/column insertion, session undo/redo, and
 * inline cell editing that writes cleanly back into the file's buffer.
 */
export function SpreadsheetView({ path, buffers, viewKey }: { path: WsPath; buffers: BufferStore; viewKey?: string }) {
  const [text, setText] = useState(() => buffers.get(path)?.text ?? '');
  const readOnly = buffers.get(path)?.state === 'readOnly';
  const { commitEdit: commitText, onKeyDown } = useBufferUndoRedo(path, buffers, viewKey);
  useEffect(() => {
    setText(buffers.get(path)?.text ?? '');
    return buffers.subscribe(path, (e) => {
      if (e.type === 'reloaded' || e.type === 'changed') setText(buffers.get(path)?.text ?? '');
    });
  }, [buffers, path]);

  const mode = delimiterForPath(path);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  const rows = useMemo(() => {
    if (mode === 'jsonl') return parseJsonLinesTable(text).rows;
    return parseDelimited(text, mode);
  }, [text, mode]);

  const [filter, setFilter] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [activeCol, setActiveCol] = useState<number | null>(null);
  const [selectedRow, setSelectedRow] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: number; draft: string } | null>(null);

  const columns = useMemo(() => Math.max(1, rows.reduce((n, r) => Math.max(n, r.length), 0)), [rows]);

  const commitRows = (nextRows: string[][]) => {
    if (readOnly) return;
    const serialized = mode === 'jsonl' ? serializeJsonLinesTable(nextRows, eol) : serializeDelimited(nextRows, mode, eol);
    commitText(serialized);
  };

  const commitEdit = () => {
    if (!editing) return;
    const { row, col, draft } = editing;
    setEditing(null);
    const next = rows.map((r) => r.slice());
    while (next.length <= row) next.push(new Array<string>(columns).fill(''));
    const targetRow = next[row]!;
    while (targetRow.length <= col) targetRow.push('');
    if (targetRow[col] === draft) return;
    targetRow[col] = draft;
    commitRows(next);
  };

  const displayIndices = useMemo(() => {
    if (rows.length === 0) return [];
    const bodyIndices: number[] = [];
    const q = filter.trim().toLowerCase();
    for (let i = 1; i < rows.length; i++) {
      if (!q || rows[i]!.some((c) => c.toLowerCase().includes(q))) bodyIndices.push(i);
    }
    if (sortCol !== null) {
      bodyIndices.sort((ia, ib) => {
        const va = rows[ia]?.[sortCol] ?? '';
        const vb = rows[ib]?.[sortCol] ?? '';
        const na = Number(va);
        const nb = Number(vb);
        const cmp = va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb) ? na - nb : va.localeCompare(vb);
        return sortAsc ? cmp : -cmp;
      });
    }
    return [0, ...bodyIndices];
  }, [rows, filter, sortCol, sortAsc]);

  const colStats = useMemo(() => {
    if (activeCol === null || rows.length <= 1) return null;
    const nums: number[] = [];
    let nonEmpty = 0;
    for (let i = 1; i < rows.length; i++) {
      const raw = (rows[i]?.[activeCol] ?? '').trim();
      if (!raw) continue;
      nonEmpty++;
      const n = Number(raw.replace(/[,$%]/g, ''));
      if (Number.isFinite(n)) nums.push(n);
    }
    if (nums.length === 0) return { label: rows[0]?.[activeCol] || `Col ${activeCol + 1}`, nonEmpty, numeric: null };
    const sum = nums.reduce((a, b) => a + b, 0);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    return {
      label: rows[0]?.[activeCol] || `Col ${activeCol + 1}`,
      nonEmpty,
      numeric: {
        sum: Math.round(sum * 1000) / 1000,
        avg: Math.round((sum / nums.length) * 1000) / 1000,
        min,
        max,
      },
    };
  }, [activeCol, rows]);

  const addRow = () => {
    const next = rows.length === 0 ? [new Array<string>(columns).fill('Column 1'), new Array<string>(columns).fill('')] : [...rows.map((r) => r.slice()), new Array<string>(columns).fill('')];
    commitRows(next);
  };

  const addColumn = () => {
    const next =
      rows.length === 0
        ? [['Column 1', 'Column 2'], ['', '']]
        : rows.map((r, idx) => {
            const copy = r.slice();
            while (copy.length < columns) copy.push('');
            copy.push(idx === 0 ? `col_${columns + 1}` : '');
            return copy;
          });
    commitRows(next);
  };

  const deleteSelectedRow = () => {
    if (selectedRow === null || selectedRow === 0 || selectedRow >= rows.length) return;
    const next = rows.filter((_, idx) => idx !== selectedRow);
    setSelectedRow(null);
    commitRows(next);
  };

  const scroller = useRef<HTMLDivElement>(null);
  const rowHeight = lengthToken('size', 'row-height');
  const virtualizer = useVirtualizer({
    count: displayIndices.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 20,
  });

  return (
    <div className="studio" data-testid="csv-view" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="studio__toolbar">
        <span className="studio__badge">{mode === 'jsonl' ? 'JSONL' : mode === '\t' ? 'TSV' : mode === '|' ? 'PSV' : 'CSV'}</span>
        <span className="studio__meta">{`${Math.max(0, rows.length - 1).toLocaleString()} rows × ${columns} cols`}</span>
        <input
          className="studio__input"
          type="search"
          placeholder="Filter rows…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {sortCol !== null && (
          <button type="button" className="studio__btn" onClick={() => setSortCol(null)}>
            Clear Sort
          </button>
        )}
        {!readOnly && (
          <>
            <button type="button" className="studio__btn" onClick={addRow} title="Append a new row">
              + Row
            </button>
            <button type="button" className="studio__btn" onClick={addColumn} title="Append a new column">
              + Column
            </button>
            {selectedRow !== null && selectedRow > 0 && (
              <button type="button" className="studio__btn studio__btn--danger" onClick={deleteSelectedRow}>
                Delete Row #{selectedRow}
              </button>
            )}
          </>
        )}
        <span className="studio__spacer" />
        {colStats && (
          <span className="studio__stats">
            <strong>{colStats.label}:</strong> {colStats.nonEmpty} filled
            {colStats.numeric
              ? ` · Sum ${colStats.numeric.sum.toLocaleString()} · Avg ${colStats.numeric.avg.toLocaleString()} · [${colStats.numeric.min} .. ${colStats.numeric.max}]`
              : ''}
          </span>
        )}
      </div>
      <div ref={scroller} className="media-view media-view--table">
        {rows.length === 0 ? (
          <div className="media-view--message">
            <span>Empty table.</span>
            {!readOnly && (
              <button type="button" className="studio__btn" onClick={addRow}>
                Initialize Table
              </button>
            )}
          </div>
        ) : (
          <div className="csv-table" style={{ height: virtualizer.getTotalSize(), ['--columns' as string]: columns }}>
            {virtualizer.getVirtualItems().map((item) => {
              const sourceIdx = displayIndices[item.index]!;
              const isHeader = item.index === 0;
              return (
                <div
                  key={`${item.index}:${sourceIdx}`}
                  className={`csv-table__row${isHeader ? ' is-header' : ''}${selectedRow === sourceIdx ? ' is-selected-row' : ''}`}
                  style={{ top: item.start, height: rowHeight }}
                  onClick={() => !isHeader && setSelectedRow(sourceIdx)}
                >
                  {Array.from({ length: columns }, (_, c) => {
                    const cellVal = rows[sourceIdx]?.[c] ?? '';
                    const isEditingCell = editing?.row === sourceIdx && editing.col === c;
                    return (
                      <span
                        key={c}
                        className={`csv-table__cell${activeCol === c ? ' is-active-col' : ''}`}
                        title={isHeader ? 'Click to inspect/sort column · Double-click to rename' : cellVal}
                        onClick={() => {
                          setActiveCol(c);
                          if (isHeader) {
                            if (sortCol === c) setSortAsc((a) => !a);
                            else {
                              setSortCol(c);
                              setSortAsc(true);
                            }
                          }
                        }}
                        onDoubleClick={(e) => {
                          if (readOnly) return;
                          e.stopPropagation();
                          setEditing({ row: sourceIdx, col: c, draft: cellVal });
                        }}
                      >
                        {isEditingCell ? (
                          <input
                            className="csv-table__editor"
                            autoFocus
                            value={editing.draft}
                            onChange={(e) => setEditing({ ...editing, draft: e.target.value })}
                            onBlur={commitEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitEdit();
                              else if (e.key === 'Escape') setEditing(null);
                            }}
                          />
                        ) : (
                          <>
                            {cellVal}
                            {isHeader && sortCol === c ? (sortAsc ? ' ▲' : ' ▼') : ''}
                          </>
                        )}
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
