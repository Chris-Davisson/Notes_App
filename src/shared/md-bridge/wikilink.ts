import type { Nodes, Parent, PhrasingContent, Root, Text } from 'mdast';
import type { Handle } from 'mdast-util-to-markdown';
import type { Processor } from 'unified';
import type { WikiLink } from './mdast-ext';
import { pointAt } from './points';

const WIKI = /(!?)\[\[([^[\]\n]+)\]\]/g;
const LINK_TYPES = new Set(['link', 'linkReference']);

/** Splits `[[wikilinks]]` out of text nodes. Text the author escaped (`\[\[`) stays text. */
export function splitWikiLinks(tree: Root, source: string): void {
  const lineStarts = lineStartsOf(source);
  const visit = (parent: Parent, inLink: boolean): void => {
    const next: Nodes[] = [];
    for (const child of parent.children as Nodes[]) {
      if (child.type === 'text' && !inLink) next.push(...splitText(child, source, lineStarts));
      else next.push(child);
      if ('children' in child) visit(child, inLink || LINK_TYPES.has(child.type));
    }
    (parent as { children: Nodes[] }).children = next;
  };
  visit(tree, false);
}

function splitText(node: Text, source: string, lineStarts: number[]): PhrasingContent[] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined || !node.value.includes('[[')) return [node];
  const slice = source.slice(start, end);
  const out: PhrasingContent[] = [];
  let valueCursor = 0;
  let sliceCursor = 0;
  const pushText = (value: string, from: number, to: number) => {
    if (value) out.push({ type: 'text', value, position: span(start + from, start + to, lineStarts) });
  };
  for (const m of node.value.matchAll(WIKI)) {
    const at = slice.indexOf(m[0], sliceCursor);
    if (at < 0) continue;
    pushText(node.value.slice(valueCursor, m.index), sliceCursor, at);
    const link: WikiLink = {
      type: 'wikiLink',
      value: m[2]!,
      embed: m[1] === '!',
      position: span(start + at, start + at + m[0].length, lineStarts),
    };
    out.push(link);
    valueCursor = m.index + m[0].length;
    sliceCursor = at + m[0].length;
  }
  if (valueCursor === 0) return [node];
  pushText(node.value.slice(valueCursor), sliceCursor, slice.length);
  return out;
}

function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function span(from: number, to: number, lineStarts: number[]) {
  return { start: pointAt(from, lineStarts), end: pointAt(to, lineStarts) };
}

export const handleWikiLink: Handle = (node: WikiLink) => `${node.embed ? '!' : ''}[[${node.value}]]`;

/** Remark plugin: parse-side transform plus the serializer handler. */
export function remarkWikiLinks(this: Processor) {
  const data = this.data();
  (data.toMarkdownExtensions ??= []).push({ handlers: { wikiLink: handleWikiLink } });
  return (tree: Root, file: unknown) => splitWikiLinks(tree, String(file));
}
