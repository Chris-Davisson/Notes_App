import type { Definition, Image, Link, Nodes, Root } from 'mdast';
import type { MdLink, SourceRange } from '../../contracts';
import type { WikiLink } from './mdast-ext';
import { parseMarkdown } from './parse';

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** True for a path relative to the note or the workspace root: no scheme, not `//host`, not a bare `#fragment`. */
export function isRelativeTarget(url: string): boolean {
  return url !== '' && !SCHEME.test(url) && !url.startsWith('//') && !url.startsWith('#');
}

export function extractLinks(text: string): MdLink[] {
  return extractLinksFrom(parseMarkdown(text), text);
}

/** Every relative link, image, reference definition and `[[wikilink]]`, in document order. */
export function extractLinksFrom(root: Root, source: string): MdLink[] {
  const out: MdLink[] = [];
  const visit = (node: Nodes) => {
    const range = rangeOf(node);
    if (range) {
      if ((node.type === 'link' || node.type === 'image') && isRelativeTarget(node.url)) {
        out.push(withTarget({ kind: node.type, target: node.url, range }, destinationRange(node, source, range)));
      } else if (node.type === 'definition' && isRelativeTarget(node.url)) {
        out.push(withTarget({ kind: 'definition', target: node.url, range }, definitionDestination(node, source, range)));
      } else if (node.type === 'wikiLink') {
        out.push(wikiLink(node as WikiLink, range));
      }
    }
    if ('children' in node) for (const child of node.children) visit(child as Nodes);
  };
  visit(root);
  return out;
}

function withTarget(link: MdLink, targetRange: SourceRange | null): MdLink {
  return targetRange ? { ...link, targetRange } : link;
}

function rangeOf(node: Nodes): SourceRange | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? null : { start, end };
}

function wikiLink(node: WikiLink, range: SourceRange): MdLink {
  const m = /^([^#|]*)(?:#([^|]*))?(?:\|(.*))?$/s.exec(node.value)!;
  const inner = range.start + (node.embed ? 3 : 2);
  const link: MdLink = { kind: 'wikiLink', target: m[1]!, range, targetRange: { start: inner, end: inner + m[1]!.length }, embed: node.embed };
  if (m[2] !== undefined) link.heading = m[2];
  if (m[3] !== undefined) link.alias = m[3];
  return link;
}

/** Index just past the `]` that closes the `[` at `open`, honouring escapes and nesting. */
function closeBracket(source: string, open: number, limit: number): number {
  let depth = 0;
  for (let i = open; i < limit; i++) {
    const c = source[i];
    if (c === '\\') i++;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Destination of an inline link or image: after `](`, either `<...>` or a run with balanced parentheses. */
function destinationRange(node: Link | Image, source: string, range: SourceRange): SourceRange | null {
  const open = source.indexOf('[', range.start);
  const close = closeBracket(source, open, range.end);
  if (open < 0 || close < 0 || source[close] !== '(') return null;
  let i = close + 1;
  while (i < range.end && /\s/.test(source[i]!)) i++;
  return destinationAt(source, i, range.end, node.url);
}

function definitionDestination(node: Definition, source: string, range: SourceRange): SourceRange | null {
  const close = closeBracket(source, source.indexOf('[', range.start), range.end);
  if (close < 0 || source[close] !== ':') return null;
  let i = close + 1;
  while (i < range.end && /\s/.test(source[i]!)) i++;
  return destinationAt(source, i, range.end, node.url);
}

/** Accepts the range only when the raw text equals the parsed URL, so a rewrite never lands on escaped or encoded text. */
function destinationAt(source: string, start: number, limit: number, url: string): SourceRange | null {
  if (source[start] === '<') {
    const end = source.indexOf('>', start);
    return end > start && end <= limit && source.slice(start + 1, end) === url ? { start: start + 1, end } : null;
  }
  let depth = 0;
  let i = start;
  for (; i < limit; i++) {
    const c = source[i]!;
    if (c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')' && depth-- === 0) break;
    else if (/\s/.test(c)) break;
  }
  return source.slice(start, i) === url ? { start, end: i } : null;
}
