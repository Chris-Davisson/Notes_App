import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { locate } from './annotations';
import { buildBook, excerpt } from './book';

const context = {
  boardPath: 'Notes/River.md' as WsPath, workspaceId: 'test',
  files: { stat: () => undefined, subscribe: () => () => {}, files: () => [] },
};

it('keeps source lines and repeated sections while promoting the leading title', () => {
  const book = buildBook('---\r\nsummary: The crossing\r\n---\r\n# **River**\r\n\r\n## Start\r\n\r\nWords\r\n\r\n## Start', context);
  expect(book).toMatchObject({ title: 'River', summary: 'The crossing', line: 4 });
  expect(book.blocks.map(b => b.line)).toEqual([6, 8, 10]);
  expect(book.sections.map(s => s.block)).toEqual([-1, 0, 2]);
  expect(buildBook('', context).title).toBe('River');
});

it('numbers notes by first use, keeps formatted definitions and resolves links across blocks', () => {
  const book = buildBook('First[^b] and again[^b].\n\nSee [this][ref].[^a]\n\n[^a]: Later\n[^b]: **Now**\n\n[ref]: guide.md', context);
  expect(book.blocks.map(b => b.refs)).toEqual([['b'], ['a']]);
  expect(book.ids.get('b')).toBe(1);
  expect(renderToStaticMarkup(book.notes.get('b'))).toContain('<strong>Now</strong>');
  expect(renderToStaticMarkup(book.blocks[1]!.content)).toContain('data-href="guide.md"');
});

it('prefers a summary, then the first paragraph for a wiki preview', () => {
  expect(excerpt('---\nsummary: Short\n---\n# Title\n\nText')).toBe('Short');
  expect(excerpt('# Title\n\nFirst *paragraph*.\n\nSecond.')).toBe('First paragraph.');
});

it('reattaches highlights after edits only when their location is clear', () => {
  const mark = { id: 'a', offset: 4, quote: 'one', note: '' };
  expect(locate('one one', mark)).toBe(4);
  expect(locate('zero and one', mark)).toBe(9);
  expect(locate('two', mark)).toBe(-1);
  expect(locate('one or one', mark)).toBe(-1);
});

const illustrated = {
  ...context,
  files: {
    ...context.files,
    files: () => ['Notes/bend.png' as WsPath],
    stat: (path: WsPath) => ({ path, kind: 'file' as const, size: 300, mtimeMs: 1 }),
  },
};

it('groups standalone images and uses the title, reference title or wiki alias for captions', () => {
  const book = buildBook('![Aerial view](bend.png "At dawn") ![[bend.png|River bend]]\n\n![Valley][view]\n\n[view]: bend.png "Upstream"', illustrated);
  const row = renderToStaticMarkup(book.blocks[0]!.content);
  expect(row.match(/<figure /g)).toHaveLength(2);
  expect(row).toContain('alt="Aerial view"');
  expect(row).toContain('<figcaption>At dawn</figcaption>');
  expect(row).toContain('<figcaption>River bend</figcaption>');
  expect(renderToStaticMarkup(book.blocks[1]!.content)).toContain('<figcaption>Upstream</figcaption>');
});

it('keeps inline and linked images in prose and ignores filenames and wiki dimensions as captions', () => {
  const book = buildBook('See ![A bend](bend.png) above.\n\n[![View](bend.png)](full.md)\n\n![bend.png](bend.png) ![[bend.png|320]]', illustrated);
  const [inline, linked, gallery] = book.blocks.map(b => renderToStaticMarkup(b.content));
  expect(inline).not.toContain('<figure');
  expect(linked).toContain('data-href="full.md"');
  expect(gallery).not.toContain('figcaption');
});

it('uses the same image and cover properties as Wiki, with local paths and wiki aliases', () => {
  const cover = (property: string) => renderToStaticMarkup(buildBook(`---\n${property}\n---\n# River\n\nText`, illustrated).cover);
  expect(cover('image: bend.png')).toContain('Notes/bend.png');
  expect(cover('cover: /Notes/bend.png')).toEqual(cover('image: bend.png'));
  expect(cover('image: ![[bend.png|From the trail]]')).toContain('<figcaption>From the trail</figcaption>');
  expect(cover('cover: "[[bend.png|320]]"')).not.toContain('figcaption');
  expect(cover('image: [[absent.png]]')).toBe('');
  expect(cover('image: https://example.com/a.png')).toBe('');
});

it('keeps an image on its own line beside the correct text even with single line breaks', () => {
  const book = buildBook('First.\r\n![[bend.png]]\r\nSecond.[^1]\r\n\r\n[^1]: Note', illustrated);
  expect(book.blocks.map(b => [b.line, b.illustrated])).toEqual([[1, false], [2, true], [3, false]]);
  expect(book.blocks[2]?.refs).toEqual(['1']);
});

it('uses nearby prose when a repeated quote moves and declines ambiguous matches', () => {
  const mark = { offset: 4, quote: 'one', before: 'red ', after: '.', note: '', id: 'm' };
  expect(locate('new one. red one.', mark)).toBe(13);
  expect(locate('new red one. red one.', mark)).toBe(-1);
});
