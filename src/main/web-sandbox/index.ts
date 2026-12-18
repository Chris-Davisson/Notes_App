import { createHash, randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import type { FileStat, WsPath, WsPathKey } from '../../contracts/paths';
import {
  parseWebUrl,
  WEB_INLINE_CSP,
  WEB_PAGE_CSP,
  webPageUrl,
  type WebAppPermissions,
  type WebAppState,
  type WebBridgeRequest,
  type WebBridgeResponse,
  type WebMount,
} from '../../contracts/web-sandbox';
import { fileKindOf } from '../../shared/file-kind';
import { extensionOf, WEB_BINARY_TYPES, WEB_TEXT_TYPES } from '../../shared/mime';
import { decode } from '../../shared/text-codec';
import { toWsPath, wsBasename, wsDirname, wsIsWithin, wsJoin, wsPathKey } from '../../shared/workspace-path';
import { fileResponse } from '../range-response';
import type { WritePath } from '../write-path';
import { EMPTY_WEB_APP_STATE, PINNED_EXTENSIONS, WebAppGrantStore, type PausedEntry } from './apps';
import { executeWebBridge, pathInWebScope } from './bridge';
import { injectWebSdk } from './sdk';

export { frameNavigationAllowed, guardWebFrames, pdfNavigationAllowed, youtubeNavigationAllowed } from './frames';
export { WebAppGrantStore, normalizeAllowedOrigin } from './apps';
export { injectWebSdk } from './sdk';

/**
 * Block: web-sandbox (main). `workspace-web://` pages (VISION Clarification 2,
 * Phase 5 decisions 1–9): capability tokens, folder/inline scopes, strict
 * offline CSP on every response, unsaved buffer overlays, hot reload, and
 * opt-in per-file capabilities (`window.notes` SDK) enforced strictly in main.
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
  /** Optional persistent per-file capability store (`<userData>/web-apps.json`). */
  apps?: WebAppGrantStore;
  /** Workspace file listing for `notes.listFiles` / `notes.openFile`. */
  entries?: () => readonly FileStat[];
  /** Active `write-path` for `notes.readText` / `notes.writeText`. */
  writePath?: () => WritePath | null;
  /** Timeout for approved `notes.fetch` calls (e.g. `syncTimeoutMs`). */
  fetchTimeoutMs?: () => number;
  /** Optional custom `fetch` implementation for tests. */
  fetchFn?: typeof fetch;
  /** Fired when a page's capability state changes or pauses on an external edit. */
  onPermissionsChanged?: (path: WsPath, state: WebAppState) => void;
  /** Fired when workspace files change inside a mounted page's granted Read scope. */
  onWorkspaceFilesChanged?: (updates: { token: string; paths: WsPath[] }[]) => void;
  /** Fired when a granted dashboard creates or updates a workspace file through `write-path`. */
  onFileWritten?: (path: WsPath, created: boolean) => void;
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
  /**
   * Files changed on disk (watcher or write-path). `editorSave` names the one file a
   * save from the app's editor wrote, with the SHA-256 of the bytes it wrote; only
   * that save keeps a page's approval. Every other change pauses a changed page.
   */
  filesChanged(paths: readonly WsPath[], source?: 'self' | 'external', editorSave?: EditorSave): void;
  /**
   * An editor save is about to write. Approval checks wait until it is done and its
   * change is handled, so they never see its new bytes before the approval follows
   * them. Call the returned function once the write has finished or failed.
   */
  editorSaveStarted(): () => void;
  /** The `workspace-web:` protocol handler. */
  handle(request: Request): Promise<Response>;
  /** Every file the page's current load requested, missing ones included. */
  loadedFiles(token: string): WsPath[];
  getPermissions(path: WsPath): Promise<WebAppState>;
  setPermissions(path: WsPath, permissions: WebAppPermissions): Promise<WebAppState>;
  reapprove(path: WsPath): Promise<WebAppState>;
  revokePermissions(path: WsPath): Promise<WebAppState>;
  bridge(token: string, request: WebBridgeRequest): Promise<WebBridgeResponse>;
}

/** A save from the app's own editor: the path and the SHA-256 of the bytes written. */
export interface EditorSave {
  path: WsPath;
  hash: string;
}

interface Loaded {
  path: WsPath;
  /** What was served: `t:` text hash, `b:` bytes hash, `m:` streamed mtime and size, `missing`. */
  fingerprint: string;
}

interface Scope {
  token: string;
  bridgeId: string;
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

  const markEntryStale = (entryPath: WsPath) => {
    const k = key(entryPath);
    for (const scope of scopes.values()) {
      if (key(scope.entry) === k) markStale(scope.token);
    }
  };

  const inside = (scope: Scope, real: string) => {
    const r = fold(real);
    const root = fold(scope.rootReal);
    return scope.rootOnly ? r === root : r === root || r.startsWith(root.endsWith(sep) ? root : root + sep);
  };

  /** Editor saves in progress and grant updates still being worked out. */
  const busy = new Set<Promise<unknown>>();
  const track = (work: Promise<unknown>) => {
    const done = work.catch(() => {}).finally(() => busy.delete(done));
    busy.add(done);
  };
  /** Resolves once no editor save or grant update is in progress. */
  const settled = async () => {
    while (busy.size) await Promise.all([...busy]);
  };

  const stateForEntry = async (entry: WsPath): Promise<WebAppState> => {
    if (!deps.apps) return { ...EMPTY_WEB_APP_STATE };
    const wsId = deps.workspaceId();
    if (!wsId) return { ...EMPTY_WEB_APP_STATE };
    // A lookup during an editor save would see bytes the approval has not followed yet, and pause it.
    await settled();
    try {
      const absolute = await deps.resolve(entry);
      const overlayActive = overlays.has(key(entry));
      return await deps.apps.getState(wsId, entry, absolute, overlayActive);
    } catch {
      return { ...EMPTY_WEB_APP_STATE };
    }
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

  const notifyDashboardChanges = async (paths: readonly WsPath[]) => {
    if (!deps.apps || !deps.onWorkspaceFilesChanged || scopes.size === 0 || paths.length === 0) return;
    const updates: { token: string; paths: WsPath[] }[] = [];
    for (const scope of scopes.values()) {
      const st = await stateForEntry(scope.entry);
      if (st.paused || st.read === 'none') continue;
      const relevant = paths.filter((p) => pathInWebScope(p, scope, st.read, deps.caseInsensitive));
      if (relevant.length > 0) updates.push({ token: scope.token, paths: relevant });
    }
    if (updates.length > 0) deps.onWorkspaceFilesChanged(updates);
  };

  /** Shows each newly paused grant on its mounted pages and reloads them with the paused SDK. */
  const notifyPaused = (paused: readonly PausedEntry[]) => {
    for (const { entryKey, state } of paused) {
      let notified = false;
      for (const scope of scopes.values()) {
        if (key(scope.entry) !== entryKey) continue;
        if (!notified) deps.onPermissionsChanged?.(scope.entry, state);
        notified = true;
        markStale(scope.token);
      }
    }
  };

  /** Pins (or checks) a code file a granted page is about to run, before it is served. */
  const checkPinned = async (scope: Scope, path: WsPath, bytes: Uint8Array) => {
    const wsId = deps.workspaceId();
    if (!deps.apps || !wsId) return;
    const hash = createHash('sha256').update(bytes).digest('hex');
    const paused = await deps.apps.checkDependency(wsId, scope.entry, path, hash);
    if (paused) notifyPaused([{ entryKey: key(scope.entry), state: paused }]);
  };

  const changed = (paths: readonly WsPath[], source: 'self' | 'external' = 'external', editorSave?: EditorSave) => {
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

    if (deps.apps) {
      const wsId = deps.workspaceId();
      if (wsId) {
        for (const p of paths) {
          if (!PINNED_EXTENSIONS.has(extensionOf(p) ?? '')) continue;
          const writtenHash = source === 'self' && editorSave && key(editorSave.path) === key(p) ? editorSave.hash : null;
          track(deps
            .resolve(p)
            .then(async (abs) => {
              if (!deps.apps || deps.workspaceId() !== wsId) return;
              // Only the user's own save keeps the approval. Agents, moves, sync,
              // outside edits and unsaved overlays are checked against it instead.
              if (writtenHash !== null && (await deps.apps.onEditorSaved(wsId, p, abs, writtenHash))) return;
              notifyPaused(await deps.apps.onFileChanged(wsId, p, abs));
            }));
        }
      }
      void notifyDashboardChanges(paths);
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
      const bridgeId = randomBytes(16).toString('hex');
      scopes.set(token, { token, bridgeId, workspaceId, entry, rootDir, rootOnly, rootReal, loaded: new Map() });
      if (deps.apps) await settled();
      const permissions = deps.apps ? await deps.apps.getState(workspaceId, entry, absolute, overlays.has(key(entry))) : undefined;
      return {
        token,
        url: webPageUrl(token, [wsBasename(entry)]),
        ...(deps.apps ? { bridgeId, permissions } : {}),
      };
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
      changed([p], 'self');
    },

    filesChanged: changed,

    editorSaveStarted() {
      let finish!: () => void;
      track(new Promise<void>((resolve) => (finish = resolve)));
      return () => finish();
    },

    loadedFiles: (token) => [...(scopes.get(token)?.loaded.values() ?? [])].map((l) => l.path),

    async getPermissions(path) {
      const entry = toWsPath(path);
      if (fileKindOf(entry) !== 'html') return { ...EMPTY_WEB_APP_STATE };
      return stateForEntry(entry);
    },

    async setPermissions(path, permissions) {
      if (!deps.apps) return { ...EMPTY_WEB_APP_STATE };
      const entry = toWsPath(path);
      if (fileKindOf(entry) !== 'html') throw new Error(`Not a web page: ${entry}`);
      const wsId = deps.workspaceId();
      if (!wsId) throw new Error('No workspace is open');
      const absolute = await deps.resolve(entry);
      const next = await deps.apps.setPermissions(wsId, entry, absolute, permissions);
      deps.onPermissionsChanged?.(entry, next);
      markEntryStale(entry);
      return next;
    },

    async reapprove(path) {
      if (!deps.apps) return { ...EMPTY_WEB_APP_STATE };
      const entry = toWsPath(path);
      if (fileKindOf(entry) !== 'html') throw new Error(`Not a web page: ${entry}`);
      const wsId = deps.workspaceId();
      if (!wsId) throw new Error('No workspace is open');
      const absolute = await deps.resolve(entry);
      const next = await deps.apps.reapprove(wsId, entry, absolute);
      deps.onPermissionsChanged?.(entry, next);
      markEntryStale(entry);
      return next;
    },

    async revokePermissions(path) {
      if (!deps.apps) return { ...EMPTY_WEB_APP_STATE };
      const entry = toWsPath(path);
      const wsId = deps.workspaceId();
      if (!wsId) return { ...EMPTY_WEB_APP_STATE };
      const next = await deps.apps.revoke(wsId, entry);
      deps.onPermissionsChanged?.(entry, next);
      markEntryStale(entry);
      return next;
    },

    async bridge(token, request) {
      const scope = scopes.get(token);
      if (!scope || scope.workspaceId !== deps.workspaceId()) {
        return { ok: false, error: 'Page session is no longer active.' };
      }
      const state = await stateForEntry(scope.entry);
      return executeWebBridge(
        {
          scope,
          state,
          caseInsensitive: deps.caseInsensitive,
          entries: () => deps.entries?.() ?? [],
          writePath: deps.writePath?.() ?? null,
          hasUnsaved: (path) => overlays.has(key(path)),
          timeoutMs: () => deps.fetchTimeoutMs?.() ?? 30000,
          fetchFn: deps.fetchFn,
          onFileWritten: deps.onFileWritten,
        },
        request,
      );
    },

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
      const isEntry = k === key(scope.entry);
      // A new load of the page: start its file list again.
      if (isEntry && request.method === 'GET') scope.loaded.clear();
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

      const shouldInjectSdk = Boolean(deps.apps && isEntry && textType === 'text/html; charset=utf-8');
      // Another code file the page runs: pinned with the page's approval (unsaved overlays are the user's own text).
      const pinned = Boolean(deps.apps && !isEntry && PINNED_EXTENSIONS.has(ext));
      // Read a pinned file only once a save to it has been followed by its pin.
      if (pinned) await settled();

      const overlay = textType ? overlays.get(k) : undefined;
      if (overlay !== undefined) {
        record(textFingerprint(overlay));
        const bodyText = shouldInjectSdk
          ? injectWebSdk(overlay, { bridgeId: scope.bridgeId, entryPath: scope.entry, permissions: await stateForEntry(scope.entry) })
          : overlay;
        const bytes = new TextEncoder().encode(bodyText);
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

      if ((textType && size <= deps.textSizeLimitBytes) || pinned) {
        // A pinned file is read whole, so the bytes checked are the bytes served.
        const rawBytes = await readFile(absolute);
        record(bytesFingerprint(rawBytes));
        if (pinned) await checkPinned(scope, path, rawBytes);
        if (shouldInjectSdk) {
          const decoded = decode(rawBytes);
          if (decoded.kind === 'text') {
            const injected = injectWebSdk(decoded.text, {
              bridgeId: scope.bridgeId,
              entryPath: scope.entry,
              permissions: await stateForEntry(scope.entry),
            });
            const outBytes = new TextEncoder().encode(injected);
            return new Response(request.method === 'HEAD' ? null : outBytes, {
              status: 200,
              headers: { ...headers, 'Content-Length': String(outBytes.length) },
            });
          }
        }
        return new Response(request.method === 'HEAD' ? null : rawBytes, { status: 200, headers: { ...headers, 'Content-Length': String(rawBytes.length) } });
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
