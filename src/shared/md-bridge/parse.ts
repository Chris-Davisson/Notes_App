import type { Nodes, Root } from 'mdast';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import './mdast-ext';
import { remarkWikiLinks } from './wikilink';

export const FRONTMATTER_FORMATS = ['yaml', 'toml'] as const;

const parser = unified().use(remarkParse).use(remarkFrontmatter, [...FRONTMATTER_FORMATS]).use(remarkGfm).use(remarkWikiLinks).freeze();

/** The bridge's one parser. Offsets in the result index into `text` as given. */
export function parseMarkdown(text: string): Root {
  const root = parser.runSync(parser.parse(text), text) as Root;
  // unified strips the leading byte order mark before assigning offsets.
  if (text.startsWith('\uFEFF')) {
    const shift = (node: Nodes) => {
      const pos = node.position;
      if (pos) for (const point of [pos.start, pos.end]) {
        if (point.offset !== undefined) point.offset++;
      }
      if ('children' in node) node.children.forEach(shift);
    };
    shift(root);
  }
  return root;
}
