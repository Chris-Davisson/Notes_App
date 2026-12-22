import { renderToStaticMarkup as html } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { buildBook } from '../reader-view/book';
import { buildArticle } from './build';
import { articleBody, ArticleHeader, Contents, Infobox } from './parts';

const path = 'Notes/Field.md' as WsPath;
const files = {
  files: () => ['Notes/a.png' as WsPath], subscribe: () => () => {},
  stat: (p: WsPath) => p === 'Notes/a.png' ? { path: p, kind: 'file' as const, size: 10, mtimeMs: 1 } : undefined,
};
const context = { boardPath: path, workspaceId: 'test', files };
function both(source: string) {
  const book = buildBook(source, context);
  const wiki = buildArticle(source, path);
  const body = articleBody(wiki, context);
  return { book, wiki, body, pages: [book.blocks.map(b => html(b.content)).join(''), html(body.lead) + html(body.rest)] };
}

it.each([
  ['---\ntitle: River\ndescription: Trip\n---', 'Field log', ['Field log']],
  ['+++\ntitle = "River"\nsummary = "Trip"\n+++', 'Field log', ['Field log']],
  ['---\ntitle: River\nsummary: Trip\n---', '**RIVER**', []],
] as const)('applies the same title rules to %s and %s', (prefix, h1, expected) => {
  const { book, wiki } = both(prefix + '\n# ' + h1 + '\n\nText.');
  expect([book.title, wiki.title]).toEqual(['River', 'River']);
  expect([book.summary, wiki.head.summary]).toEqual(['Trip', 'Trip']);
  expect(book.sections.slice(1).map(s => s.title)).toEqual(expected);
  expect(wiki.sections.map(s => s.text)).toEqual(expected);
});

it('ignores definitions for promotion and excludes quoted headings from navigation', () => {
  const { book, wiki } = both('[m]: a.png\n\n# Trip\n\n> ## Quoted\n\n## Stop\n\n#### Deep\n\n## Stop');
  expect([book.title, wiki.title]).toEqual(['Trip', 'Trip']);
  expect(book.sections.slice(1).map(s => s.title)).toEqual(['Stop', 'Stop']);
  expect(wiki.sections.map(s => s.text)).toEqual(['Stop', 'Stop']);
});

it('preserves reference and wiki captions and accessible alt text in each layout', () => {
  const { pages } = both('![Bird](a.png "At dawn") ![[a.png|Lake]]\n\n![Trail][pic]\n\n[pic]: a.png "On foot"');
  for (const page of pages) {
    expect(page).toContain('alt="Bird"');
    for (const label of ['At dawn', 'Lake', 'On foot']) expect(page).toMatch(new RegExp('<figcaption[^>]*>' + label + '</figcaption>'));
  }
});

it('keeps missing files inert and treats raw HTML as text', () => {
  for (const page of both('![Missing](absent.png)\n\n![[gone.png]]\n\n<script>bad()</script>').pages) {
    expect(page).not.toMatch(/<img |<script>/);
    expect(page).toContain('Missing');
    expect(page).toContain('gone.png');
  }
});

it('uses full-file UTF-16 offsets for both views', () => {
  const source = '---\r\ntitle: 🐦\r\n---\r\n# Different\r\n\r\n🌊 River';
  const { book, wiki } = both(source);
  const start = source.indexOf('🌊');
  expect(book.blocks.at(-1)?.start).toBe(start);
  expect(wiki.root.children.at(-1)?.position?.start.offset).toBe(start);
});

it('resolves repeated and nested references once and prefers the first duplicate definition', () => {
  const { book, body } = both('A[^x] twice[^x]\n\nB[^x]\n\n[^x]: Outer[^y]\n\n[^y]: Inner\n\n[^y]: Duplicate');
  expect(book.blocks.map(b => b.refs)).toEqual([['x', 'y'], ['x', 'y']]);
  expect(html(book.notes.get('y'))).toContain('Inner');
  expect(html(body.references)).toContain('Inner');
  expect(body.references).toHaveLength(2);
});

it('retains full offsets after a byte order mark and simple TOML lists', () => {
  const source = '\uFEFF+++\r\ntags = ["rain", "snow"]\r\n+++\r\n🌊 ![Lake](a.png)';
  const { book, wiki } = both(source);
  expect(wiki.head.tags).toEqual(['rain', 'snow']);
  expect([wiki.title, book.title]).toEqual(['Field', 'Field']);
  const block = book.blocks[0]!;
  expect(source.slice(block.start, block.end)).toBe('🌊 ![Lake](a.png)');
  expect(wiki.root.children.at(-1)?.position?.end.offset).toBe(source.length);
});

it('terminates cycles and distinguishes direct citations from nested notes', () => {
  const { book, body } = both('A[^x] twice[^x]\n\n[^x]: Outer[^y]\n\n[^y]: Back[^x]');
  expect(book.blocks[0]?.refs).toEqual(['x', 'y']);
  expect([...book.blocks[0]!.counts]).toEqual([['x', 2]]);
  expect(body.references).toHaveLength(2);
});

it('opens the source at each figure, callout line and property in both views', () => {
  const source = '+++\nsummary = "Trip"\ncover = "a.png"\n+++\n![One](a.png)\n![Two](a.png)\n\n> [!tip] Heads up\n> Bring water.\n\n<b>raw</b>';
  const { book, wiki, pages } = both(source);
  const at = (page: string, text: string) => {
    const before = page.slice(0, page.indexOf(text));
    return Number(/.*data-(?:source|field)-line="(\d+)"/s.exec(before)?.[1]);
  };
  for (const page of pages) {
    expect(['One</figcaption>', 'Two</figcaption>', 'Heads up', 'Bring water.', '&lt;b&gt;'].map(text => at(page, text))).toEqual([5, 6, 8, 9, 11]);
  }
  expect([book.summaryLine, at(html(book.cover) + '|', '|')]).toEqual([2, 3]);
  const ctx = { basePath: path, workspaceId: 'test', files, definitions: () => ({}), open: () => {}, openExternal: () => {} };
  expect(at(html(ArticleHeader({ article: wiki, editable: true })), 'Trip')).toBe(2);
  expect(at(html(Infobox({ article: wiki, editable: true, ctx, md: s => s })) + '|', '|')).toBe(3);
});

it('names citations, returns and the current section, and keeps cards inert', () => {
  const { book, wiki, pages, body } = both('# T\n\nA[^x]\n\n| a | b |\n| - | - |\n| c | d |\n\n## One\n\n## Two\n\n[^x]: Note');
  for (const page of pages) expect(page).toContain('aria-label="Footnote 1"');
  expect(html(body.references)).toContain('aria-label="Back from footnote 1"');
  expect(pages[1]).toContain('<div class="article__wide"><table');
  expect(book.sections.map(s => s.title)).toEqual(['T', 'One', 'Two']);
  const nav = html(Contents({ sections: wiki.sections, current: 1, onJump: () => {} }));
  expect(nav.match(/aria-current="location"[^>]*>([^<]+)/)?.[1]).toBe('Two');
  const card = articleBody(wiki, context, true);
  expect(html([card.lead, card.rest, card.references].flat())).not.toMatch(/<button|tabindex|data-source-line/);
});
