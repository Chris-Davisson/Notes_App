import type { Root } from 'mdast';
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
  return parser.runSync(parser.parse(text), text) as Root;
}
