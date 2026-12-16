import type { WsPath } from './paths';

/**
 * Block: media-protocol (main). Streams images, video, audio and PDF from the
 * open workspace to the renderer with HTTP Range support, so the bytes never
 * pass through IPC or sit in renderer memory (VISION §2). Every request
 * resolves through `access`; only the media types in the block's allowlist are
 * served. A PDF is shown in a frame by Chromium's viewer (Phase 5 decision 17).
 *
 * URL shape: `canvas-file://<workspace id>/<path>?v=<version>`, each path
 * segment URI-encoded. `v` (the file's mtime) only makes a changed file a new
 * URL, so a mounted image reloads; the server ignores it.
 */
export const MEDIA_SCHEME = 'canvas-file';

export function mediaUrl(workspaceId: string, path: WsPath, version?: number): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${MEDIA_SCHEME}://${workspaceId}/${encoded}${version === undefined ? '' : `?v=${Math.round(version)}`}`;
}

/** The workspace path a media URL names, or null when the URL is not one. Does not check access. */
export function parseMediaUrl(url: string): { workspaceId: string; path: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || !parsed.hostname) return null;
  const raw = parsed.pathname.replace(/^\//, '');
  if (!raw) return null;
  try {
    return { workspaceId: parsed.hostname, path: raw.split('/').map(decodeURIComponent).join('/') };
  } catch {
    return null;
  }
}

/**
 * Where a PDF is being read. Chromium's viewer runs in its own frames, so
 * main asks the viewer frame inside the app's `<iframe src>` for its page.
 * Pages count from 1. Null or false when no viewer for that source answers
 * (still loading, or the viewer changed).
 */
export interface MediaProtocolInvoke {
  'pdf:currentPage': { args: [src: string]; result: number | null };
  'pdf:goToPage': { args: [src: string, page: number]; result: boolean };
}
