import type { KeyInput } from './command-palette';
import type { WsPath } from './paths';

/**
 * Block: web-sandbox (main). Serves workspace `.html` pages and their files to
 * sandboxed frames over `workspace-web://` (VISION Clarification 2, Phase 5
 * decisions 1–9).
 *
 * URL shape: `workspace-web://page/<token>/<path inside the page's folder>`,
 * each path segment URI-encoded. Every page shares the one host, so Chromium
 * keeps every page frame in one renderer process (decision 1); the token in the
 * first path segment is the page's capability. Main maps it to the page's
 * scope; tokens live in memory only and are revoked on unmount.
 *
 * Pages are local only (decision 7): no response allows the network.
 */
export const WEB_SCHEME = 'workspace-web';
export const WEB_HOST = 'page';

/**
 * The CSP on every `workspace-web://` response. `sandbox allow-scripts` would
 * give a page loaded as a top-level document the same opaque origin a
 * sandboxed iframe has (decision 4); no page loads that way since 5b's
 * snapshots were dropped (decision 26), so it is defence in depth.
 */
export const WEB_PAGE_CSP = "default-src workspace-web: data: blob: 'unsafe-inline'; form-action 'none'; sandbox allow-scripts";

/** The value of a Live Web frame's `sandbox` attribute. Never `allow-same-origin` or `allow-popups`. */
export const WEB_FRAME_SANDBOX = 'allow-scripts';

export function webPageUrl(token: string, segments: readonly string[]): string {
  return `${WEB_SCHEME}://${WEB_HOST}/${token}/${segments.map(encodeURIComponent).join('/')}`;
}

/** A `workspace-web://` URL's token and decoded path segments, or null when the URL is not one. Does not check scope. */
export function parseWebUrl(url: string): { token: string; segments: string[] } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${WEB_SCHEME}:` || parsed.hostname !== WEB_HOST) return null;
  const [token, ...rest] = parsed.pathname.replace(/^\//, '').split('/');
  if (!token) return null;
  try {
    return { token, segments: rest.map(decodeURIComponent) };
  } catch {
    return null;
  }
}

export interface WebMount {
  token: string;
  /** The entry page's URL, for the frame's `src`. */
  url: string;
}

export interface WebSandboxInvoke {
  /** A token for one frame showing an `.html` file. Fails when the path is not a granted `.html` file. */
  'web:mount': { args: [path: WsPath]; result: WebMount };
  /** Revokes the token. */
  'web:unmount': { args: [token: string]; result: void };
}

export interface WebSandboxSends {
  /**
   * An open buffer's unsaved text, served in place of the file while any page
   * is mounted (decision 2); `null` once the buffer matches disk again.
   */
  'web:overlay': [path: WsPath, text: string | null];
}

export interface WebSandboxEvents {
  /** Pages whose loaded files changed (debounced by `webReloadDebounceMs`). A visible page reloads. */
  'web:changed': [tokens: string[]];
  /** A keymap hotkey pressed while a page frame had focus (decision 9); the renderer dispatches it. */
  'web:key': [input: KeyInput];
}
