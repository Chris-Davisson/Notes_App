import { describe, expect, it } from 'vitest';
import { isYoutubeEmbedUrl, parseYoutubeUrl, youtubeEmbedUrl } from '.';

const ID = 'dQw4w9WgXcQ';
const EMBED = `https://www.youtube-nocookie.com/embed/${ID}`;

describe('youtube links', () => {
  it('reads every common URL form', () => {
    for (const url of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}&list=PL123`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/live/${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `  http://www.youtube.com/watch?v=${ID}  `,
    ]) {
      expect(youtubeEmbedUrl(url), url).toBe(EMBED);
    }
  });

  it('keeps the start time in seconds', () => {
    expect(youtubeEmbedUrl(`https://youtu.be/${ID}?t=90`)).toBe(`${EMBED}?start=90`);
    expect(youtubeEmbedUrl(`https://www.youtube.com/watch?v=${ID}&t=1m30s`)).toBe(`${EMBED}?start=90`);
    expect(youtubeEmbedUrl(`https://www.youtube.com/watch?v=${ID}&t=1h2s`)).toBe(`${EMBED}?start=3602`);
    expect(parseYoutubeUrl(`https://www.youtube.com/watch?v=${ID}&t=junk`)?.start).toBe(0);
  });

  it('refuses anything that names no video', () => {
    for (const url of ['https://example.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/', 'https://www.youtube.com/watch?v=short', 'https://youtu.be/', 'javascript:alert(1)', 'not a url', `file:///watch?v=${ID}`, 'https://www.youtube.com/@channel']) {
      expect(youtubeEmbedUrl(url), url).toBeNull();
    }
  });

  it('recognizes only embed URLs on the privacy-enhanced host', () => {
    expect(isYoutubeEmbedUrl(EMBED)).toBe(true);
    expect(isYoutubeEmbedUrl(`${EMBED}?start=5`)).toBe(true);
    expect(isYoutubeEmbedUrl(`https://www.youtube.com/embed/${ID}`)).toBe(false);
    expect(isYoutubeEmbedUrl('https://www.youtube-nocookie.com/embed/../x')).toBe(false);
    expect(isYoutubeEmbedUrl('https://www.youtube-nocookie.com.evil.com/embed/dQw4w9WgXcQ')).toBe(false);
  });
});
