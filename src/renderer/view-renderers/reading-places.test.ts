import { describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';

const saved: unknown[] = [];
vi.mock('../ipc', () => ({
  api: {
    invoke: vi.fn(async (channel: string, _ws: string, _key: string, value?: unknown) => {
      if (channel === 'appState:set') saved.push(value);
      return channel === 'appState:get' ? { 'Books/a.pdf': { page: 4, bookmarks: [{ id: 'x', label: 'Intro', page: 2 }, { label: 'no id' }] }, junk: 3 } : undefined;
    }),
  },
}));

const { ReadingPlaces, readPlaces } = await import('./reading-places');
const P = (p: string) => p as WsPath;

describe('reading places', () => {
  it('reads saved places, dropping malformed entries', () => {
    expect(readPlaces({ 'a.epub': { chapter: 2, scroll: 1.5, bookmarks: 'no' }, b: null })).toEqual({ 'a.epub': { chapter: 2, bookmarks: [] } });
  });

  it('saves Reader highlights and a fractional block position through a move', async () => {
    const store = new ReadingPlaces('ws');
    await store.ready();
    const annotations = [{ id: 'x', quote: 'text', offset: 3, note: 'Follow up' }];
    store.setAnnotations(P('Books/a.md'), annotations);
    store.setSpot(P('Books/a.md'), { block: 7.5, scroll: 0.3 });
    store.followMove(P('Books'), P('Library'), false);
    store.flush();
    expect(readPlaces(saved.at(-1))['Library/a.md']).toEqual({ annotations, bookmarks: [], block: 7.5, scroll: 0.3 });
  });

  it('keeps the view override specific to one file through renames, reloads and clearing', async () => {
    const store = new ReadingPlaces('ws');
    await store.ready();
    const path = P('a.md');
    const other = P('b.md');
    store.setDefaultView(path, 'code');
    expect(store.defaultView(other)).toBeUndefined();
    expect(readPlaces(saved.at(-1))[path]?.defaultView).toBe('code');
    store.setDefaultView(path, 'markdown');
    store.followMove(path, other, false);
    expect(store.defaultView(other)).toBe('markdown');
    expect(store.defaultView(path)).toBeUndefined();
    store.setDefaultView(other, undefined);
    expect(readPlaces(saved.at(-1))[other]?.defaultView).toBeUndefined();
    expect(readPlaces({ 'a.md': { defaultView: 'web' } })[path]?.defaultView).toBeUndefined();
  });

  it('follows consecutive moves before the first reader opens', async () => {
    const store = new ReadingPlaces('ws');
    store.followMove(P('Books'), P('Shelf'), false);
    store.followMove(P('Shelf/a.pdf'), P('Shelf/b.pdf'), false);
    await store.ready();
    expect(store.get(P('Shelf/b.pdf'))).toMatchObject({ page: 4, bookmarks: [{ label: 'Intro' }] });
    expect(store.get(P('Books/a.pdf')).page).toBeUndefined();
    store.flush();
  });

  it('loads, records a spot, keeps bookmarks in reading order, follows a folder move, and saves', async () => {
    const store = new ReadingPlaces('ws');
    await store.ready();
    expect(store.get(P('Books/a.pdf')).page).toBe(4);
    expect(store.get(P('Books/a.pdf')).bookmarks.map((b) => b.label)).toEqual(['Intro']);
    store.setSpot(P('Books/a.pdf'), { page: 9 });
    store.addBookmark(P('Books/a.pdf'), { page: 1, label: 'Cover' });
    expect(store.get(P('Books/a.pdf')).bookmarks.map((b) => b.label)).toEqual(['Cover', 'Intro']);
    store.followMove(P('books'), P('Library/Books'), true);
    expect(store.get(P('Books/a.pdf'))).toEqual({ bookmarks: [] });
    expect(store.get(P('Library/Books/a.pdf')).page).toBe(9);
    store.flush();
    expect(Object.keys(saved.at(-1) as object)).toEqual(['Library/Books/a.pdf']);
  });
});
