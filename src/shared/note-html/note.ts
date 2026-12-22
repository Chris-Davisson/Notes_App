import type { WsPath } from '../../contracts/paths';
import { type ArticleHead, articleHead, propertyLabel, readNoteProperties } from '../article';
import { fileKindOf } from '../file-kind';
import { parseMarkdown } from '../md-bridge';
import { wsBasename } from '../workspace-path';
import { htmlBlocks } from './from-html';
import { markdownBlocks, markdownParts } from './from-markdown';
import { asFigures, type Element, elements, h, type Html, text } from './tree';

export interface Block {
  node: Element;
  /** Notes cited in it, then the notes those cite. */
  notes: string[];
  /** How often it cites each note itself. */
  cites: Map<string, number>;
  figures: boolean;
  /** Tables, code and figures can use more than the text column. */
  wide: boolean;
}

export interface Section {
  title: string;
  depth: number;
  /** Its block, or -1 for the title. */
  block: number;
}

/** A file ready for any template. Lines and offsets refer to the file as written. */
export interface Note {
  title: string;
  titleLine: number;
  titleBlock?: Block;
  head: ArticleHead;
  /** The `image` or `cover` property. */
  cover?: Element;
  /** The other properties, each with one or more values. */
  facts: { key: string; label: string; line: number; values: Html[][] }[];
  blocks: Block[];
  /** The first heading's block. Everything before it is the lead. */
  split: number;
  sections: Section[];
  /** In citation order, which is also their numbering. */
  notes: Map<string, { number: number; body: Html[] }>;
  words: number;
  /** Only Markdown can be changed from the page. */
  markdown: boolean;
}

export const headingDepth = (node: Element) => /^h[1-6]$/.test(node.tag) ? Number(node.tag[1]) : 0;
const normalized = (title: string) => title.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

interface Read { head: ArticleHead; blocks: Element[]; footnotes: Map<string, Html[]> }

function read(source: string, path: WsPath): Read {
  const markdown = fileKindOf(path) !== 'html';
  try {
    return markdown ? { head: articleHead(readNoteProperties(source)), ...markdownBlocks(parseMarkdown(source), source) } : readPage(source);
  } catch {
    // Too deeply nested to walk. The file is still readable as it was written.
    return { head: articleHead({ properties: [], end: 0 }), blocks: [h('pre', { 'data-language': '' }, [h('code', {}, [source])])], footnotes: new Map() };
  }
}

function readPage(source: string): Read {
  const { blocks, title, summary } = htmlBlocks(source);
  // The page's own heading reads better than a <title> written for browser tabs.
  const own = blocks.findIndex(block => block.tag === 'h1');
  return {
    blocks: own < 0 ? blocks : [blocks[own]!, ...blocks.filter((_, i) => i !== own)],
    footnotes: new Map(),
    head: {
      ...articleHead({ properties: [], end: 0 }),
      ...(own < 0 && title ? { title: title.value } : {}), ...(summary ? { summary: summary.value } : {}),
      lines: { ...(title ? { title: title.line } : {}), ...(summary ? { summary: summary.line } : {}) },
    },
  };
}

function coverOf(value: string | undefined): Element | undefined {
  const raw = value?.trim();
  if (!raw) return;
  const wiki = /^!?\[\[([^\]]+)\]\]$/.exec(raw)?.[1];
  const [target = '', alias = ''] = (wiki?.split('|') ?? [raw]).map(part => part.trim());
  const caption = /^\d+(?:x\d+)?$/i.test(alias) ? '' : alias;
  return h('figure', {}, [h('img', { [wiki ? 'data-wiki' : 'src']: target, alt: caption }), ...(caption ? [h('figcaption', {}, [caption])] : [])]);
}

export function readNote(source: string, path: WsPath): Note {
  const markdown = fileKindOf(path) !== 'html';
  const { head, blocks: all, footnotes } = read(source, path);

  // A leading heading is the title, unless a title property says something else.
  const first = all[0];
  const label = first?.tag === 'h1' ? text(first) : '';
  const promoted = label && (!head.title || normalized(label) === normalized(head.title)) ? first : undefined;
  const title = head.title || label || wsBasename(path).replace(/\.[^.]+$/, '');
  const titleLine = head.title ? head.lines.title! : promoted?.at?.line ?? 1;

  const numbers = new Map<string, number>();
  const citations = (nodes: readonly Html[]) => {
    const counts = new Map<string, number>();
    for (const { attrs } of elements(nodes)) {
      const id = attrs['data-cite'];
      if (id === undefined) continue;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    }
    return counts;
  };
  const sections: Section[] = [];
  let words = 0;
  const makeBlock = (written: Element, block: number): Block => {
    const node = asFigures(written);
    const depth = headingDepth(node);
    if (block >= 0 && depth && depth <= 3) sections.push({ title: text(node) || 'Untitled section', depth, block });
    words += text(written).match(/\S+/g)?.length ?? 0;
    const cites = citations([node]);
    const figures = 'data-figures' in node.attrs || node.tag === 'figure';
    return { node, cites, notes: [...cites.keys()], figures, wide: figures || node.tag === 'table' || node.tag === 'pre' };
  };
  const titleBlock = promoted && makeBlock(promoted, -1);
  const blocks = all.filter(node => node !== promoted).map(makeBlock);
  // Direct citations are numbered first. Iterating the map also visits the
  // notes this finds, once each, even when notes cite each other.
  const nested = new Map<string, string[]>();
  for (const id of numbers.keys()) nested.set(id, [...citations(footnotes.get(id) ?? []).keys()]);
  for (const block of titleBlock ? [titleBlock, ...blocks] : blocks) {
    const seen = new Set(block.notes);
    for (const id of seen) for (const next of nested.get(id) ?? []) seen.add(next);
    block.notes = [...seen];
  }
  const notes = new Map([...numbers].map(([id, number]) => [id, { number, body: footnotes.get(id) ?? [] }]));
  const heading = blocks.findIndex(block => headingDepth(block.node));
  const cover = coverOf(head.image);
  return {
    title, titleLine, ...(titleBlock ? { titleBlock } : {}), head, blocks, sections, notes, words, markdown, ...(cover ? { cover } : {}),
    split: heading < 0 ? blocks.length : heading,
    facts: head.facts.map(({ key, value, line }) => ({
      key, line, label: propertyLabel(key),
      values: [value].flat().map(item => markdownParts(parseMarkdown(item)).flatMap(part => part.html)),
    })),
  };
}

/** A few words to preview a linked note. */
export function excerpt(source: string, path: WsPath): string {
  const { head, blocks } = readNote(source, path);
  const first = blocks.find(block => block.node.tag === 'p');
  return (head.summary || (first ? text(first.node) : source.slice(0, 200))).slice(0, 300);
}
