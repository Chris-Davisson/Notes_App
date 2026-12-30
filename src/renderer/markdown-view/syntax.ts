import { commonmarkLanguage, deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { Language } from '@codemirror/language';
import { Prec, type Extension, type Text } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { GFM, type InlineContext, type MarkdownConfig, type MarkdownParser } from '@lezer/markdown';

const BRACKET = 91; // [
const BANG = 33; // !
const CLOSE = 93; // ]
const NEWLINE = 10;

/**
 * `[[value]]` and `![[value]]`, the foreign wikilinks md-bridge reads (VISION
 * Clarification 7): a `WikiLink` node with a `WikiMark` at each end. Text the
 * author escaped (`\[\[`) stays text, because the escape is consumed first.
 */
export const WikiLinks: MarkdownConfig = {
  defineNodes: [{ name: 'WikiLink' }, { name: 'WikiMark' }],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx: InlineContext, next: number, pos: number) {
        const embed = next === BANG;
        const open = embed ? pos + 1 : pos;
        if ((embed && cx.char(open) !== BRACKET) || (!embed && next !== BRACKET) || cx.char(open + 1) !== BRACKET) return -1;
        let end = open + 2;
        for (; end < cx.end; end++) {
          const c = cx.char(end);
          if (c === NEWLINE || c === BRACKET) return -1;
          if (c === CLOSE) break;
        }
        if (end === open + 2 || end + 1 >= cx.end || cx.char(end + 1) !== CLOSE) return -1;
        return cx.addElement(cx.elt('WikiLink', pos, end + 2, [cx.elt('WikiMark', pos, open + 2), cx.elt('WikiMark', end, end + 2)]));
      },
    },
  ],
};

/**
 * CommonMark with GitHub's extensions (tables, task lists, strikethrough,
 * autolinks) and wikilinks: what md-bridge parses, without the
 * sub/superscript and emoji extras of `markdownLanguage` (single `~` is
 * strikethrough to remark-gfm, as here).
 */
export function markdownSyntax(): Extension {
  return [language, Prec.high(keymap.of([{ key: 'Enter', run: insertNewlineContinueMarkup }, { key: 'Backspace', run: deleteMarkupBackward }]))];
}

/**
 * Built from `commonmarkLanguage` rather than through `markdown()`, which
 * would bundle the HTML, CSS and JavaScript languages for embedded code the
 * preview does not colour.
 */
export const language = new Language(commonmarkLanguage.data, (commonmarkLanguage.parser as MarkdownParser).configure([GFM, WikiLinks]), [], 'markdown');

/** `> [!type]` (with an optional `+` or `-` fold) opening a quote: a GitHub alert or Obsidian callout. */
export const CALLOUT = /^\s{0,3}>\s?\[!([A-Za-z][\w-]*)\]([+-]?)/;

const FENCE = /^---[ \t]*$/;

/**
 * A YAML frontmatter block at the very start of the document, as md-bridge
 * reads it (`---` lines around it): the end of its closing line, or -1.
 */
export function frontmatterEnd(doc: Text): number {
  if (doc.lines < 2 || !FENCE.test(doc.line(1).text)) return -1;
  for (let n = 2; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (FENCE.test(line.text)) return line.to;
  }
  return -1;
}
