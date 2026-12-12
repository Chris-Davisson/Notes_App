import { describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { createPreviewCache, type Preview } from './context';

const a = 'a.md' as WsPath;
const b = 'b.md' as WsPath;
const c = 'c.md' as WsPath;
const preview = (text: string): Preview => ({ ok: true, text, truncated: false });

describe('board preview cache', () => {
  it('retains recently viewed cards and releases old versions and least recently viewed files', async () => {
    const read = vi.fn(async (path: WsPath) => preview(path));
    const cache = createPreviewCache(read, 2);
    await cache.load(a, 1);
    await cache.load(a, 2);
    await cache.load(b, 1);
    expect(cache.get(a, 1)).toBeUndefined();
    expect(cache.get(a, 2)).toEqual(preview(a));
    await cache.load(c, 1);
    expect(cache.get(b, 1)).toBeUndefined();
    expect(cache.get(a, 2)).toEqual(preview(a));
    expect(cache.get(c, 1)).toEqual(preview(c));
  });

  it('shares in-flight reads, allows retries and ignores obsolete completions', async () => {
    let finish!: (p: Preview) => void;
    const read = vi.fn<() => Promise<Preview>>()
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(preview('current'));
    const cache = createPreviewCache(read, 2);
    const first = cache.load(a, 1);
    expect(cache.load(a, 1)).toBe(first);
    expect((await cache.load(a, 2)).ok).toBe(false);
    await cache.load(a, 2);
    finish(preview('old'));
    await first;
    expect(cache.get(a, 2)).toEqual(preview('current'));
    expect(read).toHaveBeenCalledTimes(3);
  });
});
