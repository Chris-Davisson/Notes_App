import { type Look, LOOKS } from '../../../contracts/view-renderers';
import { parseHtml } from '../../../shared/note-html/from-html';
import { type Element, elements, type Html } from '../../../shared/note-html/tree';
import './article.css';
import './print.css';
import './reader.css';

/**
 * A look is `<name>.html` and `<name>.css` here, plus its name in `LOOKS`.
 * The HTML places slots (see BLOCK.md). `<main>` scrolls and `<article>` is the
 * page. A wrapper whose slots are all empty is left out.
 */
const files = import.meta.glob<string>('./*.html', { query: '?raw', import: 'default', eager: true });

export interface Template {
  layout: Html[];
  /** Optional behaviour, named in `data-tools` on `<article>`. */
  tools: ReadonlySet<string>;
  slots: ReadonlySet<string>;
}

function read(look: string): Template {
  const layout = parseHtml(files[`./${look}.html`]!);
  const all: Element[] = [...elements(layout)];
  return {
    layout,
    tools: new Set(all.find(el => el.tag === 'article')?.attrs['data-tools']?.split(/\s+/)),
    slots: new Set(all.filter(el => el.tag.startsWith('note-')).map(el => el.tag.slice(5))),
  };
}

export const templates = Object.fromEntries(Object.keys(LOOKS).map(look => [look, read(look)])) as Record<Look, Template>;
