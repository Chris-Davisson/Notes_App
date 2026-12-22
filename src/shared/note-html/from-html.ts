import { parser } from '@lezer/html';
import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import { type Element, h, type Html, isBlank, isElement, type Span, text } from './tree';

type SyntaxNode = ReturnType<typeof parser.parse>['topNode'];

function decode(entity: string): string {
  const number = /^&#(x[\da-f]+|\d+);?$/i.exec(entity)?.[1];
  if (!number) return decodeNamedCharacterReference(entity.slice(1).replace(/;$/, '')) || entity;
  const code = /^x/i.test(number) ? parseInt(number.slice(1), 16) : Number(number);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\uFFFD';
}

/** HTML as written, with positions. Nothing is filtered here. */
export function parseHtml(source: string): Html[] {
  const starts = [0];
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineAt = (offset: number) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid]! <= offset) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const span = (node: SyntaxNode): Span => ({ line: lineAt(node.from), endLine: lineAt(node.to), start: node.from, end: node.to });
  const slice = (node: SyntaxNode) => source.slice(node.from, node.to);
  const inside = (parent: SyntaxNode): Html[] => {
    const out: Html[] = [];
    const push = (value: string) => {
      if (typeof out.at(-1) === 'string') out[out.length - 1] += value;
      else out.push(value);
    };
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.name === 'Element') out.push(element(node));
      else if (node.name === 'EntityReference' || node.name === 'CharacterReference') push(decode(slice(node)));
      else if (node.name === 'Text' || node.name === 'InvalidEntity') push(slice(node));
    }
    return out;
  };
  const element = (node: SyntaxNode): Element => {
    const open = node.getChild('OpenTag') ?? node.getChild('SelfClosingTag');
    const tag = open?.getChild('TagName');
    const attrs: Record<string, string> = {};
    for (const attribute of open?.getChildren('Attribute') ?? []) {
      const name = attribute.getChild('AttributeName');
      const value = attribute.getChild('AttributeValue') ?? attribute.getChild('UnquotedAttributeValue');
      if (!name) continue;
      attrs[slice(name).toLowerCase()] ??= value
        ? slice(value).replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/&(?:#x?[\da-f]+|\w+);/gi, decode) : '';
    }
    return h(tag ? slice(tag).toLowerCase() : 'span', attrs, inside(node), span(node));
  };
  return inside(parser.parse(source).topNode);
}

/** Kept, with the attributes that carry meaning. Everything else is unwrapped or dropped. */
const INLINE: Record<string, readonly string[]> = {
  a: ['href'], img: ['src', 'alt', 'title'], br: [], em: [], i: [], strong: [], b: [], u: [], s: [], del: [], ins: [], mark: [], small: [],
  sub: [], sup: [], code: [], kbd: [], samp: [], var: [], q: [], cite: [], abbr: ['title'], time: [], dfn: [],
};
const BLOCK: Record<string, readonly string[]> = {
  p: [], h1: [], h2: [], h3: [], h4: [], h5: [], h6: [], ul: [], ol: ['start'], li: [], dl: [], dt: [], dd: [], blockquote: [], pre: [], hr: [],
  figure: [], figcaption: [], table: [], caption: [], thead: [], tbody: [], tfoot: [], tr: [], th: ['scope', 'colspan', 'rowspan'], td: ['colspan', 'rowspan'],
};
const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'applet', 'svg', 'math', 'canvas', 'audio', 'video',
  'form', 'input', 'button', 'select', 'textarea', 'dialog', 'nav', 'head', 'link', 'meta', 'title', 'base']);

const isBlock = (node: Html): node is Element => isElement(node) && node.tag in BLOCK;

/** Loose text and inline elements between blocks become paragraphs. */
function paragraphs(nodes: readonly Html[]): Element[] {
  const out: Element[] = [];
  let run: Html[] = [];
  const flush = () => {
    if (run.some(node => !isBlank(node))) out.push(h('p', {}, run, run.find(isElement)?.at));
    run = [];
  };
  for (const node of nodes) {
    if (isBlock(node)) {
      flush();
      out.push(node);
    } else run.push(node);
  }
  flush();
  return out;
}

function clean(nodes: readonly Html[], pre = false): Html[] {
  return nodes.flatMap((node): Html[] => {
    if (typeof node === 'string') return [pre ? node : node.replace(/[ \t\r\n\f]+/g, ' ')];
    if (DROPPED.has(node.tag) || 'hidden' in node.attrs) return [];
    const result = cleanElement(node, pre);
    // Keep fragment targets as private metadata, never as document-wide DOM ids.
    const id = node.attrs.id || (node.tag === 'a' && node.attrs.name);
    if (id) {
      if (!isElement(result[0])) result.unshift(h('span', {}));
      const target = result[0] as Element;
      target.anchors = [id, ...target.anchors ?? []];
    }
    return result;
  });
}

function cleanElement(node: Element, pre: boolean): Html[] {
  const { tag, attrs, at } = node;
  const allowed = Object.hasOwn(INLINE, tag) ? INLINE[tag] : Object.hasOwn(BLOCK, tag) ? BLOCK[tag] : undefined;
  const children = clean(node.children, pre || tag === 'pre');
  // A wrapper means nothing itself. One holding only words was a paragraph.
  if (!allowed) return children.some(isBlock) || tag === 'span' || tag === 'font' ? children : isBlankRun(children) ? [] : [h('p', {}, children, at)];
  const kept = Object.fromEntries(allowed.filter(name => name in attrs).map(name => [name, attrs[name]!]));
  if (tag === 'pre') return [h('pre', { 'data-language': '' }, [h('code', {}, [text(children)])], at)];
  if (tag === 'img' && !kept.src) return [];
  // An unclosed <b>, or a link around a card, formats the words in each block.
  if (tag in INLINE && children.some(isBlock)) {
    return paragraphs(children).map(block => /^(p|h[1-6])$/.test(block.tag) ? { ...block, children: [h(tag, kept, block.children, at)] } : block);
  }
  // Browsers end a paragraph where a block starts inside it.
  if (/^(p|h[1-6])$/.test(tag) && children.some(isBlock)) return paragraphs(children);
  return tag === 'p' && isBlankRun(children) ? [] : [h(tag, kept, children, at)];
}

const isBlankRun = (nodes: readonly Html[]) => nodes.every(isBlank);

/** Every element a reader could see, in order. Skips hidden and discarded
 * subtrees whole, so nothing inside a template or menu can be chosen. */
function visible(nodes: readonly Html[], found: Element[] = []): Element[] {
  for (const node of nodes) {
    if (!isElement(node) || DROPPED.has(node.tag) || 'hidden' in node.attrs) continue;
    found.push(node);
    visible(node.children, found);
  }
  return found;
}

/** Empty anchors and layout placeholders can survive cleaning. Pictures count
 * as content even when the document has no text or captions. */
function hasContent(nodes: readonly Html[]): boolean {
  return nodes.some(node => typeof node === 'string' ? !!node.trim() : node.tag === 'img' || hasContent(node.children));
}

/** Try a single article first, then its surroundings if the article is empty. */
function readable(container: Element | undefined, page: readonly Html[]): Element[] {
  const content = container?.children ?? page;
  const articles = visible(content).filter(el => el.tag === 'article');
  const article = articles.length === 1 ? articles[0] : undefined;
  for (const root of article ? [article, container] : [container]) {
    const blocks = paragraphs(clean(root?.children ?? page));
    const first = blocks[0];
    if (!first || !hasContent(blocks)) continue;
    const ids = [container?.attrs.id, root !== container && root?.attrs.id].filter((id): id is string => !!id);
    if (ids.length) first.anchors = [...ids, ...first.anchors ?? []];
    return blocks;
  }
  return [];
}

/** The article in an HTML file: its blocks, title and description. */
export function htmlBlocks(source: string) {
  const page = parseHtml(source);
  const all = visible(page);
  // Documentation generators often use a landmark on a div instead of <main>.
  const main = all.find(el => el.tag === 'main') ?? all.find(el => el.attrs.role?.trim().toLowerCase() === 'main');
  const body = all.find(el => el.tag === 'body');
  let blocks = main ? readable(main, page) : [];
  if (!blocks.length) blocks = readable(body, page);
  const metadata = page.flatMap(node => isElement(node) && node.tag === 'html' ? node.children : [node])
    .flatMap(node => isElement(node) && node.tag === 'head' ? node.children : [node]).filter(isElement);
  const title = metadata.find(el => el.tag === 'title');
  const summary = metadata.find(el => el.tag === 'meta' && el.attrs.name?.toLowerCase() === 'description');
  return {
    blocks,
    ...(title && text(title).trim() ? { title: { value: text(title).trim(), line: title.at!.line } } : {}),
    ...(summary?.attrs.content?.trim() ? { summary: { value: summary.attrs.content.trim(), line: summary.at!.line } } : {}),
  };
}
