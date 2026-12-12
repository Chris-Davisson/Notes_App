import { createHash, randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import type { WsPath, WsPathKey } from '../../contracts/paths';
import { parseWebUrl, WEB_INLINE_CSP, WEB_PAGE_CSP, webPageUrl, type WebMount } from '../../contracts/web-sandbox';
import { fileKindOf } from '../../shared/file-kind';
import { extensionOf, WEB_BINARY_TYPES, WEB_TEXT_TYPES } from '../../shared/mime';
import { decode } from '../../shared/text-codec';
import { toWsPath, wsBasename, wsDirname, wsIsWithin, wsJoin, wsPathKey } from '../../shared/workspace-path';
import { fileResponse } from '../range-response';

export { frameNavigationAllowed, guardWebFrames, pdfNavigationAllowed, youtubeNavigationAllowed } from './frames';

/**
 * Block: web-sandbox (main). `workspace-web://` pages (VISION Clarification 2,
 * Phase 5 decisions 1–9): capability tokens, scope to the page's folder (the
 * entry file alone at the workspace root), the page CSP on every response,
 * unsaved buffer text served in place of the file, and change detection for
 * hot reload. Local only: nothing here allows the network.
 */
export interface WebSandboxDeps {
  /** The open workspace's id, or null with none open. */
  workspaceId(): string | null;
  /** `access.resolve`: the absolute path, or a throw when missing or not granted. */
  resolve(path: WsPath): Promise<string>;
  caseInsensitive: boolean;
  /** Text files up to this size are served whole and fingerprinted by content (`textSizeLimitBytes`). */
  textSizeLimitBytes: number;
  /** `webReloadDebounceMs`. */
  reloadDebounceMs: number;
  /** Pages whose loaded files changed; main emits `web:changed`. */
  onChanged(tokens: string[]): void;
}

export interface WebSandbox {
  mount(path: WsPath): Promise<WebMount>;
  /** Mounts a self-contained inline HTML document (no disk/workspace scope, strict offline CSP). */
  mountInline(html: string): WebMount;
  unmount(token: string): void;
  /** Revokes every token and drops every overlay (workspace closed or changed). */
  clear(): void;
  isLive(token: string): boolean;
  /** An open buffer's unsaved text (`null`: matches disk again). Kept only while a page is mounted. */
  setOverlay(path: WsPath, text: string | null): void;
  /** Files changed on disk (watcher or write-path). */
  filesChanged(paths: readonly WsPath[]): void;
  /** The `workspace-web:` protocol handler. */
  handle(request: Request): Promise<Response>;
  /** Every file the page's current load requested, missing ones included. */
  loadedFiles(token: string): WsPath[];
}

interface Loaded {
  path: WsPath;
  /** What was served: `t:` text hash, `b:` bytes hash, `m:` streamed mtime and size, `missing`. */
  fingerprint: string;
}

interface Scope {
  token: string;
  workspaceId: string;
  entry: WsPath;
  /** The page's folder; '' with `rootOnly`. */
  rootDir: WsPath;
  /** Root-level page: its scope is the entry file alone. */
  rootOnly: boolean;
  /** Real path of the folder (of the entry file with `rootOnly`): served files must resolve inside it. */
  rootReal: string;
  loaded: Map<WsPathKey, Loaded>;
}

const sha1 = (data: string | Uint8Array) => createHash('sha1').update(data).digest('hex');
const textFingerprint = (text: string) => `t:${sha1(text)}`;
const MISSING = 'missing';

export function createWebSandbox(deps: WebSandboxDeps): WebSandbox {
  const scopes = new Map<string, Scope>();
  const inlineScopes = new Map<string, { workspaceId: string | null; bytes: Uint8Array }>();
  const overlays = new Map<WsPathKey, string>();
  const stale = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const key = (path: WsPath) => wsPathKey(path, deps.caseInsensitive);
  const fold = (p: string) => (deps.caseInsensitive ? p.toLowerCase() : p);

  const flush = () => {
    timer = null;
    const tokens = [...stale].filter((t) => scopes.has(t));
    stale.clear();
    if (tokens.length) deps.onChanged(tokens);
  };
  const markStale = (token: string) => {
    stale.add(token);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, deps.reloadDebounceMs);
  };

  const inside = (scope: Scope, real: string) => {
    const r = fold(real);
    const root = fold(scope.rootReal);
    return scope.rootOnly ? r === root : r === root || r.startsWith(root.endsWith(sep) ? root : root + sep);
  };

  /** What serving `path` would answer now, as a fingerprint. */
  const fingerprintNow = async (path: WsPath): Promise<string> => {
    const text = WEB_TEXT_TYPES[extensionOf(path) ?? ''] !== undefined;
    const overlay = text ? overlays.get(key(path)) : undefined;
    if (overlay !== undefined) return textFingerprint(overlay);
    try {
      const absolute = await deps.resolve(path);
      const s = await stat(absolute);
      if (!s.isFile()) return MISSING;
      if (text && s.size <= deps.textSizeLimitBytes) return bytesFingerprint(await readFile(absolute));
      return `m:${s.mtimeMs}:${s.size}`;
    } catch {
      return MISSING;
    }
  };

  const changed = (paths: readonly WsPath[]) => {
    const byKey = new Map(paths.map((p) => [key(p), p]));
    for (const scope of scopes.values()) {
      for (const k of byKey.keys()) {
        const record = scope.loaded.get(k);
        if (!record) continue;
        void fingerprintNow(record.path).then((now) => {
          if (scopes.get(scope.token) === scope && scope.loaded.get(k) === record && now !== record.fingerprint) markStale(scope.token);
        });
      }
    }
  };

  const deny = (status: number, text: string) =>
    new Response(text, { status, headers: { 'Content-Type': 'text/plain', 'Content-Security-Policy': WEB_PAGE_CSP, 'Access-Control-Allow-Origin': '*' } });

  return {
    async mount(path) {
      const entry = toWsPath(path);
      if (fileKindOf(entry) !== 'html') throw new Error(`Not a web page: ${entry}`);
      const workspaceId = deps.workspaceId();
      if (!workspaceId) throw new Error('No workspace is open');
      const absolute = await deps.resolve(entry);
      if (!(await stat(absolute)).isFile()) throw new Error(`Not a file: ${entry}`);
      const rootDir = wsDirname(entry);
      const rootOnly = rootDir === '';
      const rootReal = await realpath(rootOnly ? absolute : dirname(absolute));
      const token = randomBytes(16).toString('hex');
      scopes.set(token, { token, workspaceId, entry, rootDir, rootOnly, rootReal, loaded: new Map() });
      return { token, url: webPageUrl(token, [wsBasename(entry)]) };
    },

    mountInline(html) {
      if (typeof html !== 'string') throw new Error('Inline web content must be a string');
      const bytes = new TextEncoder().encode(html);
      if (bytes.byteLength > deps.textSizeLimitBytes) throw new Error('Inline web content exceeds size limit');
      const token = randomBytes(16).toString('hex');
      inlineScopes.set(token, { workspaceId: deps.workspaceId(), bytes });
      return { token, url: webPageUrl(token, ['index.html']) };
    },

    unmount(token) {
      scopes.delete(token);
      inlineScopes.delete(token);
      stale.delete(token);
      if (scopes.size === 0) overlays.clear();
    },

    clear() {
      scopes.clear();
      inlineScopes.clear();
      overlays.clear();
      stale.clear();
      if (timer) clearTimeout(timer);
      timer = null;
    },

    isLive: (token) => scopes.has(token) || inlineScopes.has(token),

    setOverlay(path, text) {
      if (scopes.size === 0) return;
      let p: WsPath;
      try {
        p = toWsPath(path);
      } catch {
        return;
      }
      if (text === null) overlays.delete(key(p));
      else if (typeof text === 'string') overlays.set(key(p), text);
      else return;
      changed([p]);
    },

    filesChanged: changed,

    loadedFiles: (token) => [...(scopes.get(token)?.loaded.values() ?? [])].map((l) => l.path),

    async handle(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405, 'Method not allowed');
      const parsed = parseWebUrl(request.url);
      if (!parsed) return deny(400, 'Bad request');
      const inline = inlineScopes.get(parsed.token);
      if (inline) {
        if (inline.workspaceId !== deps.workspaceId()) return deny(403, 'Forbidden');
        if (parsed.segments.length !== 1 || parsed.segments[0] !== 'index.html') return deny(403, 'Forbidden');
        return new Response(request.method === 'HEAD' ? null : inline.bytes, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': WEB_INLINE_CSP,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Content-Length': String(inline.bytes.byteLength),
          },
        });
      }
      const scope = scopes.get(parsed.token);
      if (!scope || scope.workspaceId !== deps.workspaceId()) return deny(403, 'Forbidden');
      const { segments } = parsed;
      if (segments.length === 0 || segments.some((s) => s === '' || s === '.' || s === '..' || /[\\/\0]/.test(s))) return deny(400, 'Bad request');
      let path: WsPath;
      try {
        path = wsJoin(scope.rootDir, ...segments);
      } catch {
        return deny(400, 'Bad request');
      }
      const k = key(path);
      if (scope.rootOnly ? k !== key(scope.entry) : !wsIsWithin(path, scope.rootDir, deps.caseInsensitive)) return deny(403, 'Forbidden');
      // A new load of the page: start its file list again.
      if (k === key(scope.entry) && request.method === 'GET') scope.loaded.clear();
      const record = (fingerprint: string) => scope.loaded.set(k, { path, fingerprint });

      const ext = extensionOf(path) ?? '';
      const textType = WEB_TEXT_TYPES[ext];
      const headers: Record<string, string> = {
        'Content-Type': textType ?? WEB_BINARY_TYPES[ext] ?? 'application/octet-stream',
        'Content-Security-Policy': WEB_PAGE_CSP,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
      };

      const overlay = textType ? overlays.get(k) : undefined;
      if (overlay !== undefined) {
        record(textFingerprint(overlay));
        const bytes = new TextEncoder().encode(overlay);
        return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers: { ...headers, 'Content-Length': String(bytes.length) } });
      }

      let absolute: string;
      try {
        absolute = await deps.resolve(path);
      } catch {
        // Missing (or outside the workspace): recorded, so creating the file reloads the page.
        record(MISSING);
        return deny(404, 'Not found');
      }
      try {
        if (!inside(scope, await realpath(absolute))) return deny(403, 'Forbidden');
      } catch {
        record(MISSING);
        return deny(404, 'Not found');
      }
      let size: number;
      let mtimeMs: number;
      try {
        const s = await stat(absolute);
        if (!s.isFile()) {
          record(MISSING);
          return deny(404, 'Not found');
        }
        size = s.size;
        mtimeMs = s.mtimeMs;
      } catch {
        record(MISSING);
        return deny(404, 'Not found');
      }

      if (textType && size <= deps.textSizeLimitBytes) {
        const bytes = await readFile(absolute);
        record(bytesFingerprint(bytes));
        return new Response(request.method === 'HEAD' ? null : bytes, { status: 200, headers: { ...headers, 'Content-Length': String(bytes.length) } });
      }
      record(`m:${mtimeMs}:${size}`);
      return fileResponse(request, absolute, size, headers);
    },
  };
}

/** Text compares by decoded content (BOM aside), so a buffer's saved text matches the overlay it replaces. */
function bytesFingerprint(bytes: Uint8Array): string {
  const decoded = decode(bytes);
  return decoded.kind === 'text' ? textFingerprint(decoded.text) : `b:${sha1(bytes)}`;
}
