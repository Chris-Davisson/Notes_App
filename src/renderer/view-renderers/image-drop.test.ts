import { expect, it } from 'vitest';
import { dropSources } from './image-drop';

function transfer(fields: Record<string, string>, names: string[] = []) {
  return {
    getData: (key: string) => fields[key] ?? '',
    types: Object.keys(fields),
    files: names.map((name) => ({ name, type: '' })),
  } as unknown as DataTransfer;
}

it('prefers the browser image download to the surrounding link', () => {
  const url = 'https://example.org/asset?id=10';
  expect(dropSources(transfer({ DownloadURL: 'image/png:leaf.png:' + url, 'text/uri-list': 'https://example.org/' }), false))
    .toEqual([{ kind: 'url', url }]);
});

it('moves file manager drops only on the tree and never moves browser images', () => {
  expect(dropSources(transfer({}, ['a.txt', 'b.png']), true)).toMatchObject([{ move: true }, { move: true }]);
  expect(dropSources(transfer({}, ['a.txt', 'b.png']), false)).toMatchObject([{ move: false }]);
  expect(dropSources(transfer({ 'text/uri-list': 'https://example.org/p.png' }, ['p.png']), true)).toMatchObject([{ move: false }]);
});
