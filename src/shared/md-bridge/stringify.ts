import type { Nodes, RootContent } from 'mdast';
import { defaultHandlers, type Handle, type Info, type State } from 'mdast-util-to-markdown';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import type { Callout } from './mdast-ext';
import { FRONTMATTER_FORMATS } from './parse';
import type { MdStyle } from './style';
import { remarkWikiLinks } from './wikilink';

/** Serializes top-level mdast nodes as a run of blocks: no trailing line ending, file's own EOL. */
export function serializeBlocks(nodes: RootContent[], style: MdStyle, eol: '\n' | '\r\n'): string {
  const { tablePipeAlign, tableCellPadding, bullet, hardBreak, ...rest } = style;
  const processor = unified()
    .use(remarkGfm, { tablePipeAlign, tableCellPadding })
    .use(remarkFrontmatter, [...FRONTMATTER_FORMATS])
    .use(remarkWikiLinks)
    .use(remarkStringify, {
      ...rest,
      bullet,
      bulletOther: bullet === '-' ? '*' : '-',
      handlers: { callout: handleCallout, ...(hardBreak === 'spaces' ? { break: handleSpaceBreak } : {}) },
    });
  const root: Nodes = { type: 'root', children: nodes };
  nestBoldItalic(root, style.emphasis === '*' ? 'emphasis' : 'strong');
  const out = processor.stringify(root).replace(/\n$/, '');
  return eol === '\n' ? out : out.replace(/\r?\n/g, eol);
}

/**
 * Bold and italic over exactly the same text have no order in the editor. Nest
 * them the way the file's emphasis character writes them: `***a***` when it is
 * `*`, `**_a_**` when it is `_`.
 */
function nestBoldItalic(node: Nodes, outer: 'emphasis' | 'strong'): void {
  if (!('children' in node)) return;
  for (const child of node.children) {
    const inner = 'children' in child && child.children.length === 1 ? child.children[0] : undefined;
    if (inner && child.type !== outer && (child.type === 'emphasis' || child.type === 'strong') && inner.type === outer) {
      (inner as { type: string }).type = child.type;
      (child as { type: string }).type = outer;
    }
    nestBoldItalic(child, outer);
  }
}

/** Two trailing spaces instead of a backslash, where the stock handler would use a backslash. */
const handleSpaceBreak: Handle = (node, parent, state, info) => {
  const stock = defaultHandlers.break(node, parent, state, info);
  return stock === '\\\n' ? '  \n' : stock;
};

/** Writes `> [!TYPE]± title` raw; the stock blockquote handler would escape the marker to `\[!TYPE]`. */
const handleCallout: Handle = (node: Callout, _parent, state: State, info: Info) => {
  const exit = state.enter('blockquote');
  const tracker = state.createTracker(info);
  tracker.move('> ');
  tracker.shift(2);
  const marker = `[!${node.calloutType}]${node.fold}`;
  let value = marker;
  if (node.title.length > 0) {
    value += ' ' + state.containerPhrasing({ type: 'paragraph', children: node.title }, { ...tracker.current(), before: ' ', after: '\n' });
  }
  let body = node.children;
  const first = body[0];
  if (node.bodyJoin === 'continuation' && first?.type === 'paragraph') {
    value += '\n' + state.containerPhrasing(first, { ...tracker.current(), before: '\n', after: '\n' });
    body = body.slice(1);
  }
  if (body.length > 0) {
    // A paragraph on the very next line would merge into the marker paragraph.
    const tight = node.bodyJoin === 'tight' && body[0]!.type !== 'paragraph';
    value += (tight ? '\n' : '\n\n') + state.containerFlow({ type: 'blockquote', children: body }, tracker.current());
  }
  exit();
  return state.indentLines(value, (line, _index, blank) => '>' + (blank ? '' : ' ') + line);
};
