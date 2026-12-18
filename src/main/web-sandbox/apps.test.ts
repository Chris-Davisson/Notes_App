import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileStat, WsPath } from '../../contracts/paths';
import { createIgnoreMatcher } from '../../shared/ignore';
import { Access } from '../access';
import { createSelfChanges } from '../watcher';
import { createWritePath } from '../write-path';
import { tempWorkspace } from '../test-fixtures';
import { createWebSandbox, injectWebSdk, normalizeAllowedOrigin, WebAppGrantStore } from '.';

describe('web-sandbox capability grants and bridge', () => {
  let ws: Awaited<ReturnType<typeof tempWorkspace>>;
  let appDir: string;
  let access: Access;
  let apps: WebAppGrantStore;
  let entries: FileStat[];
  let written: { path: WsPath; created: boolean }[];
  let permEvents: { path: WsPath; paused: boolean }[];
  let dashChanges: { token: string; paths: WsPath[] }[][];
  let fetchCalls: { url: string; headers: Headers; method: string }[];
  let fetchHandler: (url: string, init?: RequestInit) => Promise<Response> | Response;

  beforeEach(async () => {
    ws = await tempWorkspace({
      'dash/index.html': '<!doctype html><html><head><title>Dash</title></head><body>Hi</body></html>',
      'dash/data.json': '{"count":1}\n',
      'notes/plan.md': '# Plan\n- [ ] Ship\n',
      'root.html': '<p>root</p>',
      'top.md': 'top-level note',
    });
    appDir = await mkdtemp(join(tmpdir(), 'web-apps-test-'));
    access = await Access.create({ registryFile: join(appDir, 'workspaces.json'), caseInsensitive: false, newId: () => 'ws-1' });
    await access.open(ws.root);
    apps = new WebAppGrantStore(join(appDir, 'web-apps.json'), false);
    entries = [
      { path: 'dash/index.html' as WsPath, kind: 'file', size: 80, mtimeMs: 1 },
      { path: 'dash/data.json' as WsPath, kind: 'file', size: 12, mtimeMs: 1 },
      { path: 'notes/plan.md' as WsPath, kind: 'file', size: 20, mtimeMs: 1 },
      { path: 'root.html' as WsPath, kind: 'file', size: 11, mtimeMs: 1 },
      { path: 'top.md' as WsPath, kind: 'file', size: 14, mtimeMs: 1 },
    ];
    written = [];
    permEvents = [];
    dashChanges = [];
    fetchCalls = [];
    fetchHandler = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  afterEach(async () => {
    await ws.dispose();
    await rm(appDir, { recursive: true, force: true });
  });

  function makeSandbox() {
    const wp = createWritePath({
      access,
      hooks: {
        beforeOverwrite: async () => {},
        afterWrite: async () => {},
        beforeDelete: async () => {},
        afterMove: async () => {},
      },
      watcher: createSelfChanges(false),
      trash: async () => {},
      textSizeLimitBytes: 1 << 20,
      renameRetryCount: 2,
      renameRetryBackoffMs: 5,
      caseInsensitive: false,
      ignored: createIgnoreMatcher([]),
    });

    return createWebSandbox({
      workspaceId: () => access.workspace?.id ?? null,
      resolve: (p) => access.resolve(p),
      caseInsensitive: false,
      textSizeLimitBytes: 1 << 20,
      reloadDebounceMs: 10,
      onChanged: () => {},
      apps,
      entries: () => entries,
      writePath: () => wp,
      fetchTimeoutMs: () => 5000,
      fetchFn: async (input, init) => {
        const url = String(input);
        fetchCalls.push({ url, headers: new Headers(init?.headers), method: init?.method ?? 'GET' });
        return fetchHandler(url, init);
      },
      onPermissionsChanged: (path, st) => permEvents.push({ path, paused: st.paused }),
      onWorkspaceFilesChanged: (u) => dashChanges.push(u),
      onFileWritten: (path, created) => written.push({ path, created }),
    });
  }

  it('validates and normalizes origins strictly (rejects wildcards, credentials, non-http schemes)', () => {
    expect(normalizeAllowedOrigin('https://api.open-meteo.com/v1/forecast?x=1')).toBe('https://api.open-meteo.com');
    expect(normalizeAllowedOrigin('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
    expect(() => normalizeAllowedOrigin('*')).toThrow();
    expect(() => normalizeAllowedOrigin('https://*.example.com')).toThrow();
    expect(() => normalizeAllowedOrigin('file:///etc/passwd')).toThrow();
    expect(() => normalizeAllowedOrigin('javascript:alert(1)')).toThrow();
    expect(() => normalizeAllowedOrigin('https://user:pass@example.com')).toThrow();
  });

  it('injects window.notes after <head> or <!doctype> while escaping script tags', () => {
    const html = '<!doctype html><html><head><title>X</title></head><body></body></html>';
    const injected = injectWebSdk(html, {
      bridgeId: 'b1',
      entryPath: 'dash/</script>.html' as WsPath,
      permissions: { read: 'workspace', write: 'none', origins: [], hasGrant: true, paused: false },
    });
    expect(injected.startsWith('<!doctype html>')).toBe(true);
    expect(injected).toContain('data-notes-sdk');
    expect(injected).not.toContain('</script>.html');
    expect(injected).toContain('\\u003c/script\\u003e.html');
  });

  it('denies all privileged calls by default and enforces read/write scopes and code-file protection', async () => {
    const sb = makeSandbox();
    const mounted = await sb.mount('dash/index.html' as WsPath);
    expect(mounted.permissions?.hasGrant).toBe(false);

    // Denied by default.
    expect((await sb.bridge(mounted.token, { action: 'listFiles' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/out.json', text: '{}' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'fetch', url: 'https://api.example.com/data' })).ok).toBe(false);

    // Grant folder-only read + folder-only write.
    await sb.setPermissions('dash/index.html' as WsPath, { read: 'folder', write: 'folder', origins: [] });
    if (process.platform !== 'win32') {
      expect((await stat(join(appDir, 'web-apps.json'))).mode & 0o777).toBe(0o600);
    }

    const folderList = await sb.bridge(mounted.token, { action: 'listFiles' });
    expect(folderList.ok).toBe(true);
    if (folderList.ok) {
      expect((folderList.data as FileStat[]).map((f) => f.path)).toEqual(['dash/data.json', 'dash/index.html']);
    }
    expect((await sb.bridge(mounted.token, { action: 'readText', path: 'dash/data.json' })).ok).toBe(true);
    expect((await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' })).ok).toBe(false);

    // Writes inside folder succeed for data/markdown, fail outside folder, and NEVER overwrite HTML/JS code files.
    const created = await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/state.json', text: '{"ok":true}\n' });
    expect(created.ok).toBe(true);
    expect(await readFile(ws.abs('dash/state.json'), 'utf8')).toBe('{"ok":true}\n');
    expect(written).toEqual([{ path: 'dash/state.json', created: true }]);

    const updated = await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/data.json', text: '{"count":2}\n' });
    expect(updated.ok).toBe(true);
    expect(await readFile(ws.abs('dash/data.json'), 'utf8')).toBe('{"count":2}\n');

    expect((await sb.bridge(mounted.token, { action: 'writeText', path: 'notes/plan.md', text: 'nope' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/index.html', text: 'pwn' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/evil.js', text: 'alert(1)' })).ok).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'writeText', path: 'dash/other.html', text: '<script>' })).ok).toBe(false);

    // Upgrade to workspace read -> can read notes/plan.md.
    await sb.setPermissions('dash/index.html' as WsPath, { read: 'workspace', write: 'folder', origins: [] });
    const plan = await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' });
    expect(plan).toEqual({ ok: true, data: '# Plan\n- [ ] Ship\n' });
  });

  it('enforces explicit API origins, strips sensitive headers, and blocks cross-origin SSRF redirects', async () => {
    const sb = makeSandbox();
    const mounted = await sb.mount('dash/index.html' as WsPath);
    await sb.setPermissions('dash/index.html' as WsPath, {
      read: 'none',
      write: 'none',
      origins: ['https://api.allowed.test'],
    });

    const ok = await sb.bridge(mounted.token, {
      action: 'fetch',
      url: 'https://api.allowed.test/v1/items',
      headers: { 'X-Custom': 'yes', Cookie: 'stolen=1', Host: 'evil.test' },
    });
    expect(ok.ok).toBe(true);
    expect(fetchCalls[0]!.headers.get('x-custom')).toBe('yes');
    expect(fetchCalls[0]!.headers.get('cookie')).toBeNull();
    expect(fetchCalls[0]!.headers.get('host')).toBeNull();

    // Unapproved origin blocked before fetch is called.
    const blocked = await sb.bridge(mounted.token, { action: 'fetch', url: 'https://evil.test/steal' });
    expect(blocked.ok).toBe(false);
    expect(fetchCalls).toHaveLength(1);

    // Redirect to unapproved internal/external origin is blocked.
    fetchHandler = () => new Response('', { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data/' } });
    const ssrf = await sb.bridge(mounted.token, { action: 'fetch', url: 'https://api.allowed.test/redirect' });
    expect(ssrf.ok).toBe(false);
    if (!ssrf.ok) expect(ssrf.error).toMatch(/not approved/i);
  });

  it('pauses permissions on external edits, keeps active grants across in-app saves, and resumes on reapprove', async () => {
    const sb = makeSandbox();
    const mounted = await sb.mount('dash/index.html' as WsPath);
    await sb.setPermissions('dash/index.html' as WsPath, { read: 'workspace', write: 'none', origins: [] });

    // In-app save keeps permissions active without pausing.
    await writeFile(ws.abs('dash/index.html'), '<!doctype html><html><head></head><body>v2</body></html>');
    sb.filesChanged(['dash/index.html' as WsPath], 'self');
    await new Promise((r) => setTimeout(r, 30));
    expect((await sb.getPermissions('dash/index.html' as WsPath)).paused).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' })).ok).toBe(true);

    // External modification pauses permissions immediately and blocks bridge calls.
    await writeFile(ws.abs('dash/index.html'), '<!doctype html><html><head></head><body>tampered</body></html>');
    sb.filesChanged(['dash/index.html' as WsPath], 'external');
    await new Promise((r) => setTimeout(r, 30));

    const paused = await sb.getPermissions('dash/index.html' as WsPath);
    expect(paused.paused).toBe(true);
    expect(permEvents.some((e) => e.path === 'dash/index.html' && e.paused)).toBe(true);

    const denied = await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error).toMatch(/paused/i);

    // Re-approve restores access cleanly.
    const resumed = await sb.reapprove('dash/index.html' as WsPath);
    expect(resumed.paused).toBe(false);
    expect((await sb.bridge(mounted.token, { action: 'readText', path: 'notes/plan.md' })).ok).toBe(true);

    // Workspace file changes notify subscribed read-granted dashboards.
    dashChanges = [];
    sb.filesChanged(['notes/plan.md' as WsPath], 'external');
    await new Promise((r) => setTimeout(r, 30));
    expect(dashChanges.some((batch) => batch.some((u) => u.token === mounted.token && u.paths.includes('notes/plan.md' as WsPath)))).toBe(true);
  });
});
