import type { BlockContext, Line, MarkdownParser } from '@lezer/markdown';
import { language } from './syntax';

// Blocks whose contents stay literal, with the text that closes each one.
const RAW: readonly [RegExp, RegExp][] = [
  [/^<(?:script|pre|style|textarea)(?:\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [/^<![A-Z]/, />/],
];
const TAG = /^<\/?[a-z][\w:.-]*(?:\s[^<>]*)?\/?>\s*$/i;
const rest = (line: Line) => line.text.slice(line.pos);
const loneTag = (line: Line) => TAG.test(rest(line)) && !RAW[0]![0].test(rest(line));

function htmlBlock(cx: BlockContext, line: Line) {
  const from = cx.lineStart + line.pos;
  if (loneTag(line)) {
    const to = cx.lineStart + line.text.length;
    cx.nextLine();
    cx.addElement(cx.elt('HTMLBlock', from, to));
    return true;
  }
  const raw = RAW.find(([open]) => open.test(rest(line)));
  if (!raw) return false;
  // How many of the enclosing quotes and lists this line continues. The parser's
  // own blocks end on it, but its types leave it out.
  const depth = () => (line as Line & { depth: number }).depth;
  let inside = true;
  while (inside && !raw[1].test(line.text) && cx.nextLine()) inside = depth() >= cx.depth;
  if (inside) cx.nextLine();
  cx.addElement(cx.elt(raw[0].source === '^<!--' ? 'CommentBlock' : 'HTMLBlock', from, cx.prevLineEnd()));
  return true;
}

/**
 * Prompts wrap Markdown in tags such as `<rules>`. CommonMark treats everything
 * from such a line to the next blank one as HTML, which would leave its Markdown
 * unformatted. Here a tag alone on its line is a block of just that line.
 */
export const promptParser = (language.parser as MarkdownParser).configure({
  parseBlock: [{ name: 'HTMLBlock', parse: htmlBlock, endLeaf: (_cx, line) => loneTag(line) }],
});
