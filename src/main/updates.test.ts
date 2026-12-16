import { afterEach, expect, it, vi } from 'vitest';
import { publishedBuild, releaseDownloads } from './updates';

afterEach(() => vi.unstubAllGlobals());

it('offers only matching rolling-alpha downloads', () => {
  const base = 'https://github.com/Chris-Davisson/Notes_App/releases/download/v0.0.1/Notes-App-0.0.1-';
  expect(releaseDownloads('win32', 'x64').map(d => d.url)).toEqual([base + 'Windows-x64-Setup.exe', base + 'Windows-x64.zip']);
  expect(releaseDownloads('darwin', 'arm64').map(d => d.url)).toEqual([base + 'macOS-Apple-Silicon.zip']);
  expect(releaseDownloads('darwin', 'x64')).toEqual([]);
  expect(releaseDownloads('linux', 'x64')).toEqual([]);
});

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
