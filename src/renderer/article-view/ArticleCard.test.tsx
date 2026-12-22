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

it('shows figure captions and references on cards without interactive reading controls', () => {
  const html = renderToStaticMarkup(
    <ArticleCard path={'Note.md' as WsPath} workspaceId="w" files={files}
      text={'[Lake](Map.md)[^a]\n\n![Bird](lake.png "Dawn")\n\n[^a]: Survey'} />,
  );
  expect(html).toContain('Dawn</figcaption>');
  expect(html).toContain('Survey');
  expect(html).not.toMatch(/<button|role="link"|tabindex=|data-source-line=/i);
});
