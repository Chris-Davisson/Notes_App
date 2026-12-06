import type { BlockContent, List, ListItem, Root, RootContent, Table, TableRow } from 'mdast';
import { segmentsToPhrasing, type Segment } from './inline';

/** A paragraph as Word and RTF both describe it: its role, its list place, and its runs. */
export interface Para {
  kind: 'para';
  role: 'normal' | 'heading' | 'quote' | 'code' | 'rule';
  /** Heading depth, 1–6. */
  depth?: number;
  list?: { level: number; ordered: boolean };
  segments: Segment[];
}

export interface TableBlock {
  kind: 'table';
  rows: Segment[][][];
}

export type DocItem = Para | TableBlock;

const plain = (segments: Segment[]) => segments.map((s) => (s.br ? '\n' : s.text)).join('');

/** Groups paragraphs into mdast: consecutive list paragraphs nest by level, quote and code paragraphs join. */
export function itemsToMdast(items: DocItem[]): Root {
  for (const item of items) normalizeMarks(item);
  const out: RootContent[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i]!;
    if (item.kind === 'table') {
      const width = Math.max(1, ...item.rows.map((r) => r.length));
      const rows: TableRow[] = item.rows.map((r) => ({
        type: 'tableRow',
        children: Array.from({ length: width }, (_, c) => ({ type: 'tableCell' as const, children: segmentsToPhrasing(r[c] ?? []) })),
      }));
      if (rows.length) out.push({ type: 'table', align: Array.from({ length: width }, () => null), children: rows } satisfies Table);
      i++;
      continue;
    }
    if (item.list) {
      const run: Para[] = [];
      while (i < items.length && items[i]!.kind === 'para' && (items[i] as Para).list) run.push(items[i++] as Para);
      out.push(...buildLists(run));
      continue;
    }
    if (item.role === 'quote') {
      const children: BlockContent[] = [];
      while (i < items.length && items[i]!.kind === 'para' && (items[i] as Para).role === 'quote' && !(items[i] as Para).list) {
        const p = items[i++] as Para;
        const phrasing = segmentsToPhrasing(p.segments);
        if (phrasing.length) children.push({ type: 'paragraph', children: phrasing });
      }
      if (children.length) out.push({ type: 'blockquote', children });
      continue;
    }
    if (item.role === 'code') {
      const lines: string[] = [];
      while (i < items.length && items[i]!.kind === 'para' && (items[i] as Para).role === 'code' && !(items[i] as Para).list) lines.push(plain((items[i++] as Para).segments));
      while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
      if (lines.length) out.push({ type: 'code', lang: null, meta: null, value: lines.join('\n') });
      continue;
    }
    i++;
    if (item.role === 'rule') {
      out.push({ type: 'thematicBreak' });
      continue;
    }
    const phrasing = segmentsToPhrasing(item.segments);
    if (!phrasing.length) continue;
    if (item.role === 'heading') out.push({ type: 'heading', depth: Math.min(6, Math.max(1, item.depth ?? 1)) as 1 | 2 | 3 | 4 | 5 | 6, children: phrasing });
    else out.push({ type: 'paragraph', children: phrasing });
  }
  return { type: 'root', children: out };
}

const all = (segments: Segment[], mark: 'bold' | 'italic') => segments.some((s) => s.text.trim()) && segments.every((s) => s.br || !s.text.trim() || s[mark]);
const drop = (segments: Segment[], mark: 'bold' | 'italic') => {
  for (const s of segments) delete s[mark];
};

/** Formatting a whole heading, quote or table header has from its role, not from its text: bold headings and header rows, italic quotes. */
function normalizeMarks(item: DocItem): void {
  if (item.kind === 'table') {
    const header = item.rows[0];
    if (header && header.every((cell) => !cell.some((s) => s.text.trim()) || all(cell, 'bold'))) for (const cell of header) drop(cell, 'bold');
    return;
  }
  if (item.role === 'heading' && all(item.segments, 'bold')) drop(item.segments, 'bold');
  if (item.role === 'quote' && all(item.segments, 'italic')) drop(item.segments, 'italic');
}

function buildLists(run: Para[]): List[] {
  const top: List[] = [];
  // stack[k]: the open list at depth k.
  const stack: List[] = [];
  const base = Math.min(...run.map((p) => p.list!.level));
  for (const p of run) {
    const level = Math.max(0, p.list!.level - base);
    while (stack.length > level + 1) stack.pop();
    while (stack.length < level + 1) {
      const list: List = { type: 'list', ordered: p.list!.ordered, start: p.list!.ordered ? 1 : null, spread: false, children: [] };
      const parent = stack[stack.length - 1];
      if (parent) {
        let host = parent.children[parent.children.length - 1];
        if (!host) {
          host = { type: 'listItem', spread: false, checked: null, children: [] };
          parent.children.push(host);
        }
        host.children.push(list);
      } else top.push(list);
      stack.push(list);
    }
    let list = stack[level]!;
    if (list.ordered !== p.list!.ordered) {
      // A different kind at the same depth starts a new list.
      const fresh: List = { type: 'list', ordered: p.list!.ordered, start: p.list!.ordered ? 1 : null, spread: false, children: [] };
      if (level === 0) top.push(fresh);
      else stack[level - 1]!.children[stack[level - 1]!.children.length - 1]!.children.push(fresh);
      stack[level] = fresh;
      stack.length = level + 1;
      list = fresh;
    }
    const item: ListItem = { type: 'listItem', spread: false, checked: null, children: [] };
    const phrasing = segmentsToPhrasing(p.segments);
    if (phrasing.length) item.children.push({ type: 'paragraph', children: phrasing });
    list.children.push(item);
  }
  return top;
}
