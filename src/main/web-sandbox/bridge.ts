import type { FileStat, WsPath } from '../../contracts/paths';
import type {
  WebAccessScope,
  WebAppState,
  WebBridgeFetchResult,
  WebBridgeFileEntry,
  WebBridgeRequest,
  WebBridgeResponse,
} from '../../contracts/web-sandbox';
import { extensionOf } from '../../shared/mime';
import { toWsPath, wsDirname, wsIsWithin, wsPathKey } from '../../shared/workspace-path';
import type { WritePath } from '../write-path';

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const BLOCKED_REQUEST_HEADERS = new Set(['host', 'origin', 'referer', 'cookie', 'connection', 'content-length']);
/**
 * A granted page writes notes and data only. Code, scripts, config and hidden files
 * stay out of reach: the page could otherwise plant something the user later runs.
 */
const WRITABLE_EXTENSIONS = new Set(['md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'log', 'canvas']);
/** Data-format files that package managers and build tools run commands from. */
const BLOCKED_WRITE_NAMES = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'composer.json', 'deno.json', 'deno.jsonc', 'tsconfig.json', 'jsconfig.json',
]);

/** Why a page may not write `target`, or null when it may. */
export function webWriteBlocked(target: WsPath): string | null {
  const segments = target.split('/');
  if (segments.some((segment) => segment.startsWith('.'))) return 'A web page cannot write hidden files or folders.';
  const name = segments[segments.length - 1]!.toLowerCase();
  if (BLOCKED_WRITE_NAMES.has(name)) return `A web page cannot write ${name}.`;
  const ext = extensionOf(target);
  if (!ext || !WRITABLE_EXTENSIONS.has(ext)) {
    return `A web page can only write notes and data files (.md, .txt, .csv, .json), not ${ext ? `.${ext} files` : 'files without an extension'}.`;
  }
  return null;
}
const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export interface WebBridgeScopeInfo {
  entry: WsPath;
  rootDir: WsPath;
  rootOnly: boolean;
}

export interface WebBridgeContext {
  scope: WebBridgeScopeInfo;
  state: WebAppState;
  caseInsensitive: boolean;
  entries(): readonly FileStat[];
  writePath: WritePath | null;
  /** Whether the app holds unsaved edits for `path` (an overlay main already knows of). */
  hasUnsaved?(path: WsPath): boolean;
  timeoutMs(): number;
  fetchFn?: typeof fetch;
  onFileWritten?(path: WsPath, created: boolean): void;
}

/** True when `target` lies inside the granted `read` or `write` scope of `scope`. */
export function pathInWebScope(
  target: WsPath,
  scope: WebBridgeScopeInfo,
  access: WebAccessScope,
  caseInsensitive: boolean,
): boolean {
  if (access === 'none') return false;
  if (access === 'workspace') return true;
  // `folder`: top-level files when the page lives at workspace root, else the page's folder tree.
  if (scope.rootOnly) return wsDirname(target) === '';
  return wsIsWithin(target, scope.rootDir, caseInsensitive);
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('Response exceeded 2 MiB size limit.');
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Response exceeded 2 MiB size limit.');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
}

function assertNotPaused(state: WebAppState): void {
  if (state.paused) {
    throw new Error('Permissions are paused because this HTML file changed outside Notes App. Re-approve it first.');
  }
}

function parseTargetPath(raw: string): WsPath {
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed) throw new Error('File path cannot be empty.');
  const path = toWsPath(trimmed);
  if (!path) throw new Error('Invalid workspace path.');
  return path;
}

/** Executes one capability-checked `window.notes` bridge call strictly inside main. */
export async function executeWebBridge(ctx: WebBridgeContext, req: WebBridgeRequest): Promise<WebBridgeResponse> {
  try {
    assertNotPaused(ctx.state);
    switch (req.action) {
      case 'listFiles': {
        if (ctx.state.read === 'none') {
          return { ok: false, error: 'Permission denied: grant Read access in this page’s Permissions bar.' };
        }
        const folderFilter = req.folder?.trim() ? toWsPath(req.folder.trim().replace(/^\/+|\/+$/g, '')) : null;
        const files: WebBridgeFileEntry[] = [];
        for (const stat of ctx.entries()) {
          if (stat.kind !== 'file') continue;
          if (!pathInWebScope(stat.path, ctx.scope, ctx.state.read, ctx.caseInsensitive)) continue;
          if (folderFilter && !wsIsWithin(stat.path, folderFilter, ctx.caseInsensitive)) continue;
          files.push({ path: stat.path, size: stat.size, mtimeMs: stat.mtimeMs });
        }
        files.sort((a, b) => a.path.localeCompare(b.path));
        return { ok: true, data: files };
      }

      case 'readText': {
        if (ctx.state.read === 'none') {
          return { ok: false, error: 'Permission denied: grant Read access in this page’s Permissions bar.' };
        }
        const target = parseTargetPath(req.path);
        if (!pathInWebScope(target, ctx.scope, ctx.state.read, ctx.caseInsensitive)) {
          return { ok: false, error: `Permission denied: "${target}" is outside this page’s Read scope.` };
        }
        if (!ctx.writePath) return { ok: false, error: 'No workspace is open.' };
        const res = await ctx.writePath.readText(target);
        if (!res.ok) return { ok: false, error: res.message ?? `Could not read "${target}" (${res.reason}).` };
        return { ok: true, data: res.content.text };
      }

      case 'resolveOpen': {
        if (ctx.state.read === 'none') {
          return { ok: false, error: 'Permission denied: grant Read access to open workspace files.' };
        }
        const target = parseTargetPath(req.path);
        if (!pathInWebScope(target, ctx.scope, ctx.state.read, ctx.caseInsensitive)) {
          return { ok: false, error: `Permission denied: "${target}" is outside this page’s Read scope.` };
        }
        const targetKey = wsPathKey(target, ctx.caseInsensitive);
        const hit = ctx.entries().find((e) => e.kind === 'file' && wsPathKey(e.path, ctx.caseInsensitive) === targetKey);
        if (!hit) return { ok: false, error: `File not found: "${target}".` };
        return { ok: true, data: hit.path };
      }

      case 'writeText': {
        if (ctx.state.write === 'none') {
          return { ok: false, error: 'Permission denied: grant Write access in this page’s Permissions bar.' };
        }
        const target = parseTargetPath(req.path);
        if (!pathInWebScope(target, ctx.scope, ctx.state.write, ctx.caseInsensitive)) {
          return { ok: false, error: `Permission denied: "${target}" is outside this page’s Write scope.` };
        }
        if (wsPathKey(target, ctx.caseInsensitive) === wsPathKey(ctx.scope.entry, ctx.caseInsensitive)) {
          return { ok: false, error: 'A web page cannot overwrite its own entry file.' };
        }
        const blocked = webWriteBlocked(target);
        if (blocked) return { ok: false, error: blocked };
        if (ctx.hasUnsaved?.(target)) {
          return { ok: false, error: `Cannot overwrite "${target}" while it has unsaved edits in an open tab. Save or revert it first.` };
        }
        if (!ctx.writePath) return { ok: false, error: 'No workspace is open.' };
        if (typeof req.text !== 'string') return { ok: false, error: 'writeText requires a string.' };

        const existing = await ctx.writePath.readText(target);
        if (existing.ok) {
          const saved = await ctx.writePath.writeText({
            path: target,
            text: req.text,
            bom: existing.content.bom,
            expectedMtimeMs: existing.content.mtimeMs,
            source: 'app',
          });
          if (!saved.ok) {
            return { ok: false, error: ('message' in saved && saved.message) || `Could not save "${target}" (${saved.reason}).` };
          }
          ctx.onFileWritten?.(target, false);
          return { ok: true, data: { ok: true, path: target, created: false } };
        }
        if (existing.reason !== 'notFound') {
          return { ok: false, error: existing.message ?? `Cannot write "${target}" (${existing.reason}).` };
        }
        const created = await ctx.writePath.createFile(target, req.text);
        if (!created.ok) {
          return { ok: false, error: ('message' in created && created.message) || `Could not create "${target}" (${created.reason}).` };
        }
        ctx.onFileWritten?.(target, true);
        return { ok: true, data: { ok: true, path: target, created: true } };
      }

      case 'fetch': {
        const result = await fetchAllowedOrigin(ctx, req);
        return { ok: true, data: result };
      }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchAllowedOrigin(
  ctx: WebBridgeContext,
  req: Extract<WebBridgeRequest, { action: 'fetch' }>,
): Promise<WebBridgeFetchResult> {
  if (ctx.state.origins.length === 0) {
    throw new Error('Permission denied: no network origins are approved for this page.');
  }
  const method = (req.method ?? 'GET').toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(`HTTP method "${method}" is not allowed.`);
  }

  const allowed = new Set(ctx.state.origins);
  const parseChecked = (rawUrl: string): URL => {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new Error(`Invalid URL: "${rawUrl}".`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are allowed.');
    }
    if (!allowed.has(url.origin)) {
      throw new Error(`Network access to ${url.origin} is not approved. Add it in Permissions first.`);
    }
    return url;
  };

  let currentUrl = parseChecked(req.url);
  const headers: Record<string, string> = {};
  if (req.headers) {
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (!lower || BLOCKED_REQUEST_HEADERS.has(lower)) continue;
      headers[k] = String(v);
    }
  }

  const fetchImpl = ctx.fetchFn ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ctx.timeoutMs());

  try {
    let redirects = 0;
    let curMethod = method;
    let curBody = curMethod === 'GET' || curMethod === 'HEAD' ? undefined : req.body;

    while (true) {
      const res = await fetchImpl(currentUrl.toString(), {
        method: curMethod,
        headers,
        body: curBody,
        redirect: 'manual',
        signal: ac.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          if (++redirects > MAX_REDIRECTS) throw new Error('Too many redirects.');
          const next = new URL(loc, currentUrl);
          currentUrl = parseChecked(next.toString());
          if (res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod === 'POST')) {
            curMethod = 'GET';
            curBody = undefined;
          }
          continue;
        }
      }

      const text = curMethod === 'HEAD' ? '' : await readBoundedText(res, MAX_FETCH_BYTES);
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        resHeaders[k] = v;
      });
      return {
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        headers: resHeaders,
        text,
      };
    }
  } catch (err) {
    if (ac.signal.aborted) throw new Error(`Network request to ${currentUrl.origin} timed out.`, { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
