import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { ArticleCard } from './ArticleCard';

const files = { stat: () => undefined, subscribe: () => () => {}, files: () => [] };

it('shows a note card as an article: header, info box, lead and plain-text Contents', () => {
  const html = renderToStaticMarkup(
    <ArticleCard
      path={'Bore.md' as WsPath}
      text={'---\nlayout: article\nsummary: A wave\ntags: [ocean]\ntype: Wave\n---\n\n# Tidal bore\n\nA **tidal bore** travels upstream.\n\n## Formation\n\nTides.\n\n## Famous\n\nSevern.\n'}
      workspaceId="w"
      files={files}
    />,
  );
  expect(html).toContain('data-testid="card-article"');
  expect(html).toContain('<h1 class="article__title">Tidal bore</h1>');
  expect(html).toContain('A wave');
  expect(html).toMatch(/<th scope="row">Type<\/th><td>.*Wave/);
  expect(html).toContain('<strong>tidal bore</strong>');
  // No Edit button and no clickable Contents on a card: a click there selects the card.
  expect(html).not.toContain('article__edit');
  expect(html).toContain('<li><span>Formation</span></li>'.replace('<li>', '<li style="--level:0">'));
});
