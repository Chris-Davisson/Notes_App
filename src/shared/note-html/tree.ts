/**
 * Semantic HTML in memory. Every formatted view of a note is drawn from this,
 * whatever the file was written in. It is rebuilt from the file and never saved.
 */
export interface Span {
  /** 1-based. */
  line: number;
  endLine: number;
  /** UTF-16 offsets into the whole file. */
  start: number;
  end: number;
}

export interface Element {
  tag: string;
  attrs: Record<string, string>;
  children: Html[];
  /** Where it was written. */
  at?: Span;
  anchors?: string[];
}

export type Html = string | Element;

/** An element; attributes without a value are left out. */
export function h(tag: string, attrs: Record<string, string | null | undefined>, children: Html[] = [], at?: Span): Element {
  const kept = Object.entries(attrs).filter((pair): pair is [string, string] => pair[1] != null);
  return { tag, attrs: Object.fromEntries(kept), children, ...(at ? { at } : {}) };
}

export const isElement = (node: Html | undefined): node is Element => typeof node === 'object';

/** What someone reads: no citations, no image descriptions. */
export const text = (node: Html | readonly Html[]): string =>
  typeof node === 'string' ? node : ('tag' in node ? node.children : node).map(text).join('');

/** Every element, parents first. A list, since nested generators slow down with depth. */
export function elements(nodes: readonly Html[], found: Element[] = []): Element[] {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    found.push(node);
    elements(node.children, found);
  }
  return found;
}

export const isBlank = (node: Html) => typeof node === 'string' ? !node.trim() : node.tag === 'br';

export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

const CAPTIONLESS = /^(?:image|photo|\d+(?:x\d+)?)$|\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

/** A paragraph of nothing but images becomes figures. The image title, then a
 * descriptive alt text, supplies the caption; filenames and sizes do not. */
export function asFigures(node: Element): Element {
  if (node.tag !== 'p') return node;
  const images = node.children.filter(child => !isBlank(child)).filter(isElement);
  if (!images.length || node.children.some(child => !isBlank(child) && !(isElement(child) && child.tag === 'img'))) return node;
  const figures = h('div', { 'data-figures': '' }, images.map(image => {
    const { title, alt = '' } = image.attrs;
    const caption = title?.trim() || (CAPTIONLESS.test(alt.trim()) ? '' : alt.trim());
    return h('figure', {}, [image, ...(caption ? [h('figcaption', {}, [caption])] : [])], image.at);
  }), node.at);
  if (node.anchors) figures.anchors = node.anchors;
  return figures;
}
