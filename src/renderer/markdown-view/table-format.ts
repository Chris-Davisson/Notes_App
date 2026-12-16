/**
 * Block: markdown-view. Lines up a GFM table in the file's own text, so it
 * reads as a grid in Text view and in any other editor: every row gets
 * leading and trailing pipes, each column is padded to its widest cell, and
 * the delimiter row gets one dash per character. Alignment colons are kept,
 * and right and centre columns pad on the side they align to. Cell text is
 * never changed, only the spaces around it.
 */

type Align = 'left' | 'right' | 'center' | 'none';

const DELIMITER = /^:?-+:?$/;
/** East Asian wide and fullwidth characters and pictographs take two columns. */
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1F300}-\u{1F64F}\u{1F900}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;
/** Combining marks, zero-width spaces and joiners, and variation selectors take none. */
const MARK = /^\p{M}$/u;
const zeroWidth = (ch: string) => {
  const cp = ch.codePointAt(0)!;
  return MARK.test(ch) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0xfe00 && cp <= 0xfe0f);
};

/** Columns a monospace editor gives `text`. */
export function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += zeroWidth(ch) ? 0 : WIDE.test(ch) ? 2 : 1;
  return w;
}

/** A row's cells between unescaped pipes, trimmed, without the outer pipes. */
export function splitCells(line: string): { indent: string; cells: string[] } {
  const indent = /^[ \t]*/.exec(line)![0];
  let body = line.slice(indent.length).replace(/\s+$/, '');
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === '\\' && i + 1 < body.length) {
      cur += ch + body[++i]!;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return { indent, cells };
}

function alignOf(cell: string): Align {
  const l = cell.startsWith(':');
  const r = cell.endsWith(':');
  return l && r ? 'center' : r ? 'right' : l ? 'left' : 'none';
}

function pad(cell: string, width: number, align: Align): string {
  const gap = width - displayWidth(cell);
  if (gap <= 0) return cell;
  if (align === 'right') return ' '.repeat(gap) + cell;
  if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + cell + ' '.repeat(Math.ceil(gap / 2));
  return cell + ' '.repeat(gap);
}

function delimiter(width: number, align: Align): string {
  const dashes = (n: number) => '-'.repeat(Math.max(1, n));
  if (align === 'center') return ':' + dashes(width - 2) + ':';
  if (align === 'left') return ':' + dashes(width - 1);
  if (align === 'right') return dashes(width - 1) + ':';
  return dashes(width);
}

/**
 * The table's lines lined up, or null when they are not a table (no
 * delimiter row second). Rows with more cells than the header keep the extra
 * cells after the last column, since a renderer ignores them.
 */
export function formatTable(lines: readonly string[]): string[] | null {
  if (lines.length < 2) return null;
  const rows = lines.map(splitCells);
  const head = rows[0]!;
  const delim = rows[1]!.cells;
  const columns = head.cells.length;
  if (delim.length !== columns || !delim.every((c) => DELIMITER.test(c.replace(/\s+/g, '')))) return null;
  const aligns = delim.map((c) => alignOf(c.replace(/\s+/g, '')));
  // Three is the narrowest delimiter that reads as one (`---`, `:-:`).
  const widths = aligns.map(() => 3);
  rows.forEach((r, i) => {
    if (i === 1) return;
    for (let c = 0; c < columns; c++) widths[c] = Math.max(widths[c]!, displayWidth(r.cells[c] ?? ''));
  });
  const indent = head.indent;
  return rows.map((r, i) => {
    const cells = i === 1
      ? aligns.map((a, c) => delimiter(widths[c]!, a))
      : aligns.map((a, c) => pad(r.cells[c] ?? '', widths[c]!, a));
    const extra = i === 1 ? [] : r.cells.slice(columns);
    return `${indent}| ${[...cells, ...extra].join(' | ')} |`;
  });
}
