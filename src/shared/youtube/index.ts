/**
 * YouTube links on boards (Phase 5 decision 33). A JSON Canvas link node whose
 * URL names a YouTube video renders as an embed from the privacy-enhanced
 * host. Not a block: a shared lookup for whiteboard-view and main's frame guard.
 */
export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
const EMBED_PREFIX = `${YOUTUBE_EMBED_ORIGIN}/embed/`;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const WATCH_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);
const PATH_FORMS = new Set(['embed', 'shorts', 'live', 'v']);
const SECONDS_PER = { h: 3600, m: 60, s: 1 } as const;

/** `t=90`, `t=90s`, `t=1m30s`, `start=90`: whole seconds, or 0. */
function startSeconds(raw: string | null): number {
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!parts || !parts[0]) return 0;
  return Number(parts[1] ?? 0) * SECONDS_PER.h + Number(parts[2] ?? 0) * SECONDS_PER.m + Number(parts[3] ?? 0) * SECONDS_PER.s;
}

/** The video id and start time a YouTube URL names, or null when it names no video. */
export function parseYoutubeUrl(raw: string): { id: string; start: number } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let id: string | undefined;
  if (host === 'youtu.be') id = segments[0];
  else if (WATCH_HOSTS.has(host)) {
    if (segments[0] === 'watch') id = url.searchParams.get('v') ?? undefined;
    else if (segments[0] && PATH_FORMS.has(segments[0])) id = segments[1];
  }
  if (!id || !VIDEO_ID.test(id)) return null;
  return { id, start: startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}

/** The embed URL for a YouTube video link, or null when the URL names no video. */
export function youtubeEmbedUrl(raw: string): string | null {
  const video = parseYoutubeUrl(raw);
  if (!video) return null;
  return `${EMBED_PREFIX}${video.id}${video.start > 0 ? `?start=${video.start}` : ''}`;
}

/** True for an embed URL on the privacy-enhanced host (what a card frame may load). */
export function isYoutubeEmbedUrl(raw: string): boolean {
  return raw.startsWith(EMBED_PREFIX) && VIDEO_ID.test(raw.slice(EMBED_PREFIX.length).split(/[?#]/)[0] ?? '');
}

/** True for any URL on the embed host (frames YouTube loads inside its own player). */
export function isYoutubeOrigin(raw: string): boolean {
  return raw === YOUTUBE_EMBED_ORIGIN || raw.startsWith(`${YOUTUBE_EMBED_ORIGIN}/`);
}
