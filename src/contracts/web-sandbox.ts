import type { KeyInput } from './command-palette';
import type { WsPath } from './paths';

/**
 * Block: web-sandbox (main). Serves workspace `.html` pages (and self-contained
 * inline HTML/CSS/JS nodes) to sandboxed frames over `workspace-web://`
 * (`docs/VISION.md` Clarification 2).
 *
 * URL shape: `workspace-web://page/<token>/<path inside the page's folder>`,
 * each path segment URI-encoded. Every page shares one host so Chromium keeps
 * every page frame in one renderer process; the token in the first path segment
 * is the page's capability. Main maps it to the page's scope; tokens live in
 * memory only and are revoked on unmount.
 *
 * Pages are strictly offline: no response allows network access.
 */
export const WEB_SCHEME = 'workspace-web';
export const WEB_HOST = 'page';

/**
 * The CSP on every workspace `workspace-web://` response. `sandbox allow-scripts`
 * provides defence in depth alongside the iframe's `sandbox` attribute.
 */
export const WEB_PAGE_CSP = "default-src workspace-web: data: blob: 'unsafe-inline'; form-action 'none'; sandbox allow-scripts";

/**
 * Stricter CSP for self-contained inline HTML/CSS/JS snippets held inside `.page`
 * or `.canvas` text nodes: inline scripts/styles and data/blob URIs only, zero
 * workspace file access and zero network access.
 */
export const WEB_INLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; form-action 'none'; sandbox allow-scripts";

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
  /** A token for one frame showing self-contained inline HTML/CSS/JS (no workspace file scope, no network). */
  'web:mountInline': { args: [html: string]; result: WebMount };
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
