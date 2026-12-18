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

export type WebAccessScope = 'none' | 'folder' | 'workspace';

export interface WebAppPermissions {
  read: WebAccessScope;
  write: WebAccessScope;
  /** Explicitly approved HTTP/HTTPS origins (e.g. `https://api.open-meteo.com`). Never wildcards. */
  origins: string[];
}

export interface WebAppState extends WebAppPermissions {
  /** True when any capability is configured for this page. */
  hasGrant: boolean;
  /** True when the entry HTML changed outside Notes App since last approval; capabilities stay blocked until re-approved. */
  paused: boolean;
}

export interface WebMount {
  token: string;
  /** The entry page's URL, for the frame's `src`. */
  url: string;
  /** Per-mount random nonce authenticating `postMessage` bridge traffic from this iframe. */
  bridgeId?: string;
  /** Effective capability state when mounted (omitted for inline HTML snippets). */
  permissions?: WebAppState;
}

export type WebBridgeRequest =
  | { action: 'listFiles'; folder?: string }
  | { action: 'readText'; path: string }
  | { action: 'writeText'; path: string; text: string }
  | { action: 'resolveOpen'; path: string }
  | { action: 'fetch'; url: string; method?: string; headers?: Record<string, string>; body?: string };

export interface WebBridgeFileEntry {
  path: WsPath;
  size: number;
  mtimeMs: number;
}

export interface WebBridgeFetchResult {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  text: string;
}

export type WebBridgeResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

export interface WebSandboxInvoke {
  /** A token for one frame showing an `.html` file. Fails when the path is not a granted `.html` file. */
  'web:mount': { args: [path: WsPath]; result: WebMount };
  /** A token for one frame showing self-contained inline HTML/CSS/JS (no workspace file scope, no network). */
  'web:mountInline': { args: [html: string]; result: WebMount };
  /** Revokes the token. */
  'web:unmount': { args: [token: string]; result: void };
  /** Reads the saved capability state for a workspace `.html` page. */
  'web:getPermissions': { args: [path: WsPath]; result: WebAppState };
  /** Saves explicit per-file capabilities for a workspace `.html` page (stored in app data). */
  'web:setPermissions': { args: [path: WsPath, permissions: WebAppPermissions]; result: WebAppState };
  /** Re-approves a paused `.html` page after inspecting an external edit. */
  'web:reapprove': { args: [path: WsPath]; result: WebAppState };
  /** Revokes all granted capabilities for a workspace `.html` page. */
  'web:revokePermissions': { args: [path: WsPath]; result: WebAppState };
  /** Executes a capability-checked `window.notes` SDK call from a mounted page in main. */
  'web:bridge': { args: [token: string, request: WebBridgeRequest]; result: WebBridgeResponse };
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
  /** Capability state changed (grant edited, revoked, or paused after an external file edit). */
  'web:permissionsChanged': [path: WsPath, state: WebAppState];
  /** Scoped workspace file change notifications for dashboards subscribed to `notes.onFilesChanged`. */
  'web:workspaceFilesChanged': [updates: { token: string; paths: WsPath[] }[]];
  /** A granted web app wrote or created a workspace file via `write-path`; renderer refreshes buffers/tree. */
  'web:fileWritten': [path: WsPath, created: boolean];
}
