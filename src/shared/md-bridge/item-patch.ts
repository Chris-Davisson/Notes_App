import type { List, ListItem, RootContent, Table } from 'mdast';
import type { Node as PmNode } from 'prosemirror-model';
import { blockToMdast } from './from-schema';
import { serializeBlocks } from './stringify';
import type { MdStyle } from './style';

export interface Replacement {
  start: number;
  end: number;
  text: string;
}

interface Context {
  source: string;
  style: MdStyle;
  eol: '\n' | '\r\n';
}

/**
 * Item-level patch of an edited list: each changed item keeps its own marker
 * and indent, and only its changed child blocks (or checkbox) are rewritten.
 * Null when the edit changes the list's shape (items added, removed, or
 * re-spread); the caller then re-serializes the whole list.
 */
export function patchList(before: PmNode, after: PmNode, md: List, ctx: Context): Replacement[] | null {
  if (before.type !== after.type || !sameAttrs(before, after) || before.childCount !== after.childCount) return null;
  const out: Replacement[] = [];
  for (let i = 0; i < before.childCount; i++) {
    const o = before.child(i);
    const n = after.child(i);
    if (o.eq(n)) continue;
    const r = patchItem(o, n, md.children[i]!, ctx);
    if (!r) return null;
    out.push(...r);
  }
  return out;
}

function patchItem(before: PmNode, after: PmNode, md: ListItem, ctx: Context): Replacement[] | null {
  if (before.attrs.spread !== after.attrs.spread || before.childCount !== after.childCount) return null;
  const out: Replacement[] = [];
  const itemStart = md.position?.start.offset;
  if (itemStart === undefined) return null;

  if (before.attrs.checked !== after.attrs.checked) {
    if (before.attrs.checked === null || after.attrs.checked === null) return null;
    const limit = md.children[0]?.position?.start.offset ?? md.position?.end.offset ?? itemStart;
    const box = /\[[ xX]\]/.exec(ctx.source.slice(itemStart, limit));
    if (!box) return null;
    const start = itemStart + box.index;
    out.push({ start, end: start + 3, text: after.attrs.checked ? '[x]' : '[ ]' });
  }

  const indent = contentIndent(md, ctx.source);
  if (indent === null) return null;
  for (let j = 0; j < before.childCount; j++) {
    const o = before.child(j);
    const n = after.child(j);
    if (o.eq(n)) continue;
    const child = md.children[j] as RootContent;
    const start = child.position?.start.offset;
    const end = child.position?.end.offset;
    if (start === undefined || end === undefined) return null;
    const nested = child.type === 'list' ? patchList(o, n, child, ctx) : null;
    if (nested) {
      out.push(...nested);
      continue;
    }
    const lines = serializeBlocks([blockToMdast(n)], ctx.style, ctx.eol).split(ctx.eol);
    out.push({ start, end, text: lines.map((l, k) => (k === 0 || l === '' ? l : indent + l)).join(ctx.eol) });
  }
  return out;
}

/** Spaces that put a continuation line in the item's content column. Null inside block quotes or tab indents. */
function contentIndent(md: ListItem, source: string): string | null {
  const start = md.position!.start.offset!;
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const prefix = source.slice(lineStart, start);
  if (!/^ *$/.test(prefix)) return null;
  const m = /^([-*+]|\d{1,9}[.)])( *)/.exec(source.slice(start));
  if (!m) return null;
  const spaces = m[2]!.length;
  const width = prefix.length + m[1]!.length + (spaces >= 1 && spaces <= 4 ? spaces : 1);
  return ' '.repeat(width);
}

/**
 * Row-level patch of an edited table that is not column-padded: each changed
 * row's line is taken from the re-serialized table, so the delimiter row and
 * every other row keep their bytes. Null for padded tables (an edit can change
 * every row's padding) and for edits that add rows, columns, or alignment.
 */
export function patchTable(before: PmNode, after: PmNode, md: Table, ctx: Context): Replacement[] | null {
  if (ctx.style.tablePipeAlign || !sameAttrs(before, after) || before.childCount !== after.childCount) return null;
  for (let r = 0; r < before.childCount; r++) if (before.child(r).childCount !== after.child(r).childCount) return null;
  const lines = serializeBlocks([blockToMdast(after)], ctx.style, ctx.eol).split(ctx.eol);
  const out: Replacement[] = [];
  for (let r = 0; r < before.childCount; r++) {
    if (before.child(r).eq(after.child(r))) continue;
    const row = md.children[r];
    const start = row?.position?.start.offset;
    const end = row?.position?.end.offset;
    const line = lines[r === 0 ? 0 : r + 1];
    if (start === undefined || end === undefined || line === undefined) return null;
    const original = ctx.source.slice(start, end);
    let text = line;
    if (!original.startsWith('|')) text = text.replace(/^\| ?/, '');
    if (!original.trimEnd().endsWith('|')) text = text.replace(/ ?\|$/, '');
    out.push({ start, end, text });
  }
  return out;
}

function sameAttrs(a: PmNode, b: PmNode): boolean {
  return JSON.stringify(a.attrs) === JSON.stringify(b.attrs);
}
