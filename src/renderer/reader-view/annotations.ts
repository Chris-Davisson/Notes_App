import type { Annotation } from '../view-renderers/reading-places';

/** A quote can move when the source changes. Avoid guessing among duplicates. */
export function locate(text: string, { offset, quote, before, after }: Annotation) {
  if (!quote) return -1;
  if (before === undefined && after === undefined && text.startsWith(quote, offset)) return offset;
  const first = text.indexOf(quote);
  if (first === text.lastIndexOf(quote)) return first;
  const context = (before ?? '') + quote + (after ?? '');
  const original = offset - (before?.length ?? 0);
  if (original >= 0 && text.startsWith(context, original)) return offset;
  const match = text.indexOf(context);
  return match >= 0 && match === text.lastIndexOf(context) ? match + (before?.length ?? 0) : -1;
}

/** Only index prose, so inserting a margin note never shifts saved offsets. */
function indexProse(page: HTMLElement) {
  const nodes: { node: Text; start: number; end: number; block: number }[] = [];
  let text = '';
  for (const body of page.querySelectorAll<HTMLElement>('[data-prose]')) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let current: Node | null;
    while ((current = walker.nextNode())) {
      if (current.parentElement?.closest('button, [data-ref], input, textarea, select, [aria-hidden="true"]')) continue;
      const node = current as Text;
      const start = text.length;
      text += node.data;
      nodes.push({ node, start, end: text.length, block: Number(body.dataset.prose) });
    }
    text += '\n';
  }
  return { nodes, text };
}

export function capture(page: HTMLElement, range: Range): Annotation | undefined {
  const { nodes, text } = indexProse(page);
  const first = nodes.find(n => n.node === range.startContainer);
  const last = nodes.find(n => n.node === range.endContainer);
  if (!first || !last) return;
  const offset = first.start + range.startOffset;
  const quote = text.slice(offset, last.start + range.endOffset);
  if (quote.trim()) return {
    offset, quote, id: crypto.randomUUID(), note: '',
    before: text.slice(Math.max(0, offset - 32), offset),
    after: text.slice(offset + quote.length, offset + quote.length + 32),
  };
}

export function markPassages(page: HTMLElement, annotations: readonly Annotation[]) {
  const positions = new Map<string, number>();
  const ranges: Range[] = [];
  const highlights = CSS.highlights.get('reader-mark') ?? new Highlight();
  CSS.highlights.set('reader-mark', highlights);
  const { nodes, text } = indexProse(page);
  for (const mark of annotations) {
    const start = locate(text, mark);
    if (start < 0) continue;
    const end = start + mark.quote.length;
    // One range per text node keeps intervening asides out of the highlight.
    for (const item of nodes) {
      if (item.end <= start) continue;
      if (item.start >= end) break;
      if (!positions.has(mark.id)) positions.set(mark.id, item.block);
      const range = document.createRange();
      range.setStart(item.node, Math.max(0, start - item.start));
      range.setEnd(item.node, Math.min(end, item.end) - item.start);
      highlights.add(range);
      ranges.push(range);
    }
  }
  return { positions, clear: () => ranges.forEach(range => highlights.delete(range)) };
}
