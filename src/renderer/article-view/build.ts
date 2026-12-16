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
  let body = text.slice(fm.end);
  let root: Root;
  try {
    root = parseMarkdown(body);
  } catch {
    return { head, title: head.title ?? fileTitle(path), lead: body, rest: '', sections: [] };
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
  body = body.slice(start);
  const at = split - start;
  return { head, title: title || fileTitle(path), lead: withDefs(body.slice(0, at)), rest: withDefs(body.slice(at)), sections };
}

function plain(node: Nodes | Heading): string {
  if ('value' in node && typeof node.value === 'string') {
    if (node.type !== 'wikiLink') return node.value;
    const [target = '', alias] = node.value.split('|');
    return alias ?? target;
  }
  return 'children' in node ? (node.children as Nodes[]).map(plain).join('') : '';
}

const fileTitle = (path: WsPath) => wsBasename(path).replace(/\.[^.]+$/, '');
