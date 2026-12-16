import { afterEach, expect, it, vi } from 'vitest';
import { publishedBuild } from './updates';

afterEach(() => vi.unstubAllGlobals());

it('checks only the release tag and accepts full commit IDs', async () => {
  const sha = 'a'.repeat(40);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ object: { type: 'commit', sha } }))
    .mockResolvedValueOnce(Response.json({ object: { type: 'commit', sha: 'bad' } }))
    .mockResolvedValueOnce(new Response('', { status: 403 }))
    .mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', request);
  expect(await publishedBuild()).toBe(sha);
  expect(request).toHaveBeenCalledWith('https://api.github.com/repos/Chris-Davisson/Notes_App/git/ref/tags/v0.0.1', expect.objectContaining({ redirect: 'error' }));
  for (let i = 0; i < 3; i++) expect(await publishedBuild()).toBeNull();
});
