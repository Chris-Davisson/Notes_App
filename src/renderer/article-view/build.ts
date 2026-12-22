import type { Heading, Nodes, Root } from 'mdast';
import type { WsPath } from '../../contracts/paths';
import { articleHead, readFrontmatter } from '../../shared/article';
import { parseMarkdown } from '../../shared/md-bridge';
import { wsBasename } from '../../shared/workspace-path';

export interface Section {
  depth: number;
  text: string;
}

export interface BuiltArticle {
  head: ReturnType<typeof articleHead>;
  title: string;
  /** Parsed body without the promoted title, including note-wide definitions. */
  root: Root;
  bodyLine: number;
  titleLine: number;
  split: number;
  /** Markdown before the first section heading (the lead), and from it on. */
  lead: string;
  rest: string;
  /** Headings to depth 3 in document order, the way the body renders them. */
  sections: Section[];
}

/** Splits a note into an article's parts. A leading `# Title` becomes the title unless the properties name one. */
export function buildArticle(text: string, path: WsPath): BuiltArticle {
  const fm = readFrontmatter(text);
  const head = articleHead(fm);
  const body = text.slice(fm.end);
  const bodyLine = text.slice(0, fm.end).split('\n').length;
  let root: Root;
  try {
    root = parseMarkdown(body);
  } catch {
    root = { type: 'root', children: [{ type: 'code', value: body }] };
  }
  let title = head.title;
  let start = 0;
  const first = root.children[0];
  const titleHeading = first?.type === 'heading' && first.depth === 1 ? first : undefined;
  if (titleHeading) {
    title ??= plain(titleHeading);
    start = titleHeading.position?.end.offset ?? 0;
  }
  const split = root.children.find((n) => n.type === 'heading' && (n.position?.start.offset ?? 0) >= start && n !== titleHeading)?.position?.start.offset ?? body.length;
  const definitions = root.children
    .filter((n) => n.type === 'definition')
    .map((n) => body.slice(n.position!.start.offset, n.position!.end.offset))
    .join('\n');
  const withDefs = (s: string) => (definitions && s.trim() ? `${s}\n\n${definitions}\n` : s);
  const sections: Section[] = [];
  const visit = (n: Nodes) => {
    if (n.type === 'heading' && n !== titleHeading && n.depth <= 3) sections.push({ depth: n.depth, text: plain(n) || 'Untitled section' });
    if ('children' in n) for (const c of n.children) visit(c as Nodes);
  };
  visit(root);
  return {
    head, title: title || fileTitle(path), sections,
    bodyLine, titleLine: bodyLine + (titleHeading?.position?.start.line ?? 1) - 1, split, root: titleHeading ? { ...root, children: root.children.slice(1) } : root,
    lead: withDefs(body.slice(start, split)), rest: withDefs(body.slice(split)),
  };
}

export function plain(node: Nodes | Heading): string {
  if ('value' in node && typeof node.value === 'string') {
    if (node.type !== 'wikiLink') return node.value;
    const [target = '', alias] = node.value.split('|');
    return alias ?? target;
  }
  return 'children' in node ? (node.children as Nodes[]).map(plain).join('') : '';
}

const fileTitle = (path: WsPath) => wsBasename(path).replace(/\.[^.]+$/, '');
