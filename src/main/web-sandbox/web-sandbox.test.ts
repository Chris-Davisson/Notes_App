import { mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { parseWebUrl, WEB_INLINE_CSP, WEB_PAGE_CSP, webPageUrl } from '../../contracts/web-sandbox';
import { Access } from '../access';
import { tempWorkspace, until } from '../test-fixtures';
import { createWebSandbox, frameNavigationAllowed, pdfNavigationAllowed, youtubeNavigationAllowed, type WebSandbox } from '.';

const ID = 'ws-1';
const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
let appDir: string;
let access: Access;
let sandbox: WebSandbox;
let changed: string[][];

beforeEach(async () => {
  ws = await tempWorkspace({
    'site/index.html': '<link rel="stylesheet" href="./style.css"><script type="module" src="./app.js"></script>',
    'site/style.css': 'body {}',
    'site/app.js': 'export {}',
    'site/sub/data.json': '{"a":1}',
    'site/clip.mp4': BYTES,
    'site/blob.bin': BYTES.subarray(0, 10),
    'other/index.html': '<p>other</p>',
    'other/secret.css': 'secret',
    'root.html': '<p>root</p>',
    'sibling.css': 'sibling',
    'note.md': '# note',
  });
  appDir = await mkdtemp(join(tmpdir(), 'web-app-'));
  access = await Access.create({ registryFile: join(appDir, 'workspaces.json'), caseInsensitive: false, newId: () => ID });
  await access.open(ws.root);
  changed = [];
  sandbox = createWebSandbox({
    workspaceId: () => access.workspace?.id ?? null,
    resolve: (p) => access.resolve(p),
    caseInsensitive: false,
    textSizeLimitBytes: 1 << 20,
    reloadDebounceMs: 10,
    onChanged: (tokens) => changed.push(tokens),
  });
});
afterEach(async () => {
  await ws.dispose();
  await rm(appDir, { recursive: true, force: true });
});

const mount = (path: string) => sandbox.mount(path as WsPath);
const get = (token: string, segments: string[], headers: Record<string, string> = {}) =>
  sandbox.handle(new Request(webPageUrl(token, segments), { headers }));
const getUrl = (url: string) => sandbox.handle(new Request(url));

describe('web-sandbox scope', () => {
  it('mounts an .html file on one shared host with the token in the path, and refuses anything else', async () => {
    const a = await mount('site/index.html');
    const b = await mount('site/index.html');
    expect(a.token).toMatch(/^[0-9a-f]{32}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.url).toBe(`workspace-web://page/${a.token}/index.html`);
    expect(parseWebUrl(a.url)).toEqual({ token: a.token, segments: ['index.html'] });
    await expect(mount('note.md')).rejects.toThrow();
    await expect(mount('missing.html')).rejects.toThrow();
    await expect(mount('../x.html')).rejects.toThrow();
  });

  it('serves the page and its folder with the page CSP, CORS, no-store and the right types', async () => {
    const { token } = await mount('site/index.html');
    const page = await get(token, ['index.html']);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('content-security-policy')).toBe(WEB_PAGE_CSP);
    expect(page.headers.get('access-control-allow-origin')).toBe('*');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await get(token, ['app.js'])).headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await (await get(token, ['sub', 'data.json'])).text()).toBe('{"a":1}');
    expect((await get(token, ['blob.bin'])).headers.get('content-type')).toBe('application/octet-stream');
  });

  it('page CSP allows no network', () => {
    expect(WEB_PAGE_CSP).not.toMatch(/https?:/);
    expect(WEB_PAGE_CSP).toContain('sandbox allow-scripts');
    expect(WEB_PAGE_CSP).toContain("form-action 'none'");
  });

  it('streams media with Range', async () => {
    const { token } = await mount('site/index.html');
    const part = await get(token, ['clip.mp4'], { Range: 'bytes=10-19' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/1000');
    expect(part.headers.get('content-security-policy')).toBe(WEB_PAGE_CSP);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(BYTES.subarray(10, 20));
  });

  it('blocks ../ past the folder, encoded dots and separators, and absolute paths', async () => {
    const { token } = await mount('site/index.html');
    // The URL parser folds ../ at the path root, which leaves no token: refused.
    expect((await getUrl(`workspace-web://page/${token}/../other/secret.css`)).status).toBe(403);
    expect((await getUrl(`workspace-web://page/${token}/%2e%2e/other/secret.css`)).status).toBe(403);
    expect((await getUrl(`workspace-web://page/${token}/..%2fother%2fsecret.css`)).status).toBe(400);
    expect((await getUrl(`workspace-web://page/${token}/%2fetc%2fpasswd`)).status).toBe(400);
    expect((await getUrl(`workspace-web://page/${token}/C:%5Cwindows`)).status).toBe(400);
    expect((await getUrl(`workspace-web://page/${token}/`)).status).toBe(400);
  });

  it('refuses unknown tokens, another host, other methods and a closed workspace', async () => {
    const { token } = await mount('site/index.html');
    expect((await get('0'.repeat(32), ['index.html'])).status).toBe(403);
    expect((await getUrl(`workspace-web://${token}/index.html`)).status).toBe(400);
    expect((await sandbox.handle(new Request(webPageUrl(token, ['index.html']), { method: 'POST', body: 'x' }))).status).toBe(405);
    sandbox.unmount(token);
    expect((await get(token, ['index.html'])).status).toBe(403);
    const again = await mount('site/index.html');
    access.close();
    expect((await get(again.token, ['index.html'])).status).toBe(403);
  });

  it("a token cannot read another page's folder", async () => {
    const site = await mount('site/index.html');
    await mount('other/index.html');
    expect((await get(site.token, ['secret.css'])).status).toBe(404);
  });

  it('a root-level page loads nothing but itself', async () => {
    const { token } = await mount('root.html');
    expect((await get(token, ['root.html'])).status).toBe(200);
    expect((await get(token, ['sibling.css'])).status).toBe(403);
    expect((await get(token, ['note.md'])).status).toBe(403);
    expect((await get(token, ['site', 'style.css'])).status).toBe(403);
  });

  it('a link inside the folder cannot reach outside it', async () => {
    // A directory junction: file symlinks need admin rights or Developer Mode on Windows.
    await symlink(ws.abs('other'), ws.abs('site/link'), 'junction');
    const { token } = await mount('site/index.html');
    expect((await get(token, ['link', 'secret.css'])).status).toBe(403);
  });
});

describe('web-sandbox loaded files and changes', () => {
  it('records what the page requested, missing files included, and starts over on a new load', async () => {
    const { token } = await mount('site/index.html');
    await get(token, ['index.html']);
    await get(token, ['style.css']);
    expect((await get(token, ['later.js'])).status).toBe(404);
    expect(sandbox.loadedFiles(token).sort()).toEqual(['site/index.html', 'site/later.js', 'site/style.css']);
    await get(token, ['index.html']);
    expect(sandbox.loadedFiles(token)).toEqual(['site/index.html']);
  });

  it('a change to a loaded file marks its page, once per burst; an unchanged rewrite does not', async () => {
    const { token } = await mount('site/index.html');
    const other = await mount('other/index.html');
    await get(token, ['index.html']);
    await get(token, ['style.css']);
    await get(other.token, ['index.html']);
    await writeFile(ws.abs('site/style.css'), 'body {}');
    sandbox.filesChanged(['site/style.css' as WsPath]);
    await new Promise((r) => setTimeout(r, 50));
    expect(changed).toEqual([]);
    await writeFile(ws.abs('site/style.css'), 'body { color: red }');
    await writeFile(ws.abs('site/index.html'), '<p>new</p>');
    sandbox.filesChanged(['site/style.css' as WsPath]);
    sandbox.filesChanged(['site/index.html' as WsPath, 'note.md' as WsPath]);
    await until(() => (changed.length ? true : undefined));
    await new Promise((r) => setTimeout(r, 50));
    expect(changed).toEqual([[token]]);
  });

  it('creating a file the page asked for marks it', async () => {
    const { token } = await mount('site/index.html');
    await get(token, ['later.js']);
    await writeFile(ws.abs('site/later.js'), 'export {}');
    sandbox.filesChanged(['site/later.js' as WsPath]);
    await until(() => (changed.length ? true : undefined));
    expect(changed).toEqual([[token]]);
    await unlink(ws.abs('site/later.js'));
  });

  it('serves unsaved buffer text in place of the file, and a save of the same text is not a change', async () => {
    const { token } = await mount('site/index.html');
    await get(token, ['style.css']);
    sandbox.setOverlay('site/style.css' as WsPath, 'body { color: blue }');
    await until(() => (changed.length ? true : undefined));
    expect(changed).toEqual([[token]]);
    expect(await (await get(token, ['style.css'])).text()).toBe('body { color: blue }');
    changed = [];
    // Autosave writes the same text, and the renderer drops the overlay.
    await writeFile(ws.abs('site/style.css'), '\ufeffbody { color: blue }');
    sandbox.setOverlay('site/style.css' as WsPath, null);
    sandbox.filesChanged(['site/style.css' as WsPath]);
    await new Promise((r) => setTimeout(r, 50));
    expect(changed).toEqual([]);
    // The file's own bytes again, BOM included (Response.text() would strip it).
    expect(Buffer.from(await (await get(token, ['style.css'])).arrayBuffer())).toEqual(Buffer.from('\ufeffbody { color: blue }'));
  });

  it('keeps overlays only while a page is mounted', async () => {
    sandbox.setOverlay('site/style.css' as WsPath, 'ignored');
    const { token } = await mount('site/index.html');
    expect(await (await get(token, ['style.css'])).text()).toBe('body {}');
    sandbox.setOverlay('site/style.css' as WsPath, 'shown');
    sandbox.unmount(token);
    const again = await mount('site/index.html');
    expect(await (await get(again.token, ['style.css'])).text()).toBe('body {}');
  });
});

describe('frame navigation', () => {
  const live = new Set(['aaa', 'bbb']);
  const isLive = (t: string) => live.has(t);
  const url = (token: string, file = 'index.html') => `workspace-web://page/${token}/${file}`;

  it('lets a blank frame load a live page, and a page move within its own token', () => {
    expect(frameNavigationAllowed('', url('aaa'), isLive)).toBe(true);
    expect(frameNavigationAllowed('about:blank', url('aaa'), isLive)).toBe(true);
    expect(frameNavigationAllowed(url('aaa'), url('aaa', 'about.html'), isLive)).toBe(true);
    expect(frameNavigationAllowed(url('aaa'), 'about:srcdoc', isLive)).toBe(true);
  });

  it('blocks other tokens, dead tokens, and every other scheme; nothing is handed out', () => {
    expect(frameNavigationAllowed(url('aaa'), url('bbb'), isLive)).toBe(false);
    expect(frameNavigationAllowed('', url('dead'), isLive)).toBe(false);
    expect(frameNavigationAllowed(url('aaa'), 'https://example.com/', isLive)).toBe(false);
    expect(frameNavigationAllowed(url('aaa'), 'http://example.com/', isLive)).toBe(false);
    expect(frameNavigationAllowed(url('aaa'), 'file:///etc/passwd', isLive)).toBe(false);
    expect(frameNavigationAllowed(url('aaa'), 'canvas-file://ws/a.png', isLive)).toBe(false);
    expect(frameNavigationAllowed(url('aaa'), 'data:text/html,hi', isLive)).toBe(false);
    expect(frameNavigationAllowed('workspace-web://aaa/index.html', url('aaa'), isLive)).toBe(false);
  });
});

describe('PDF frame navigation', () => {
  const pdf = (v = 1) => `canvas-file://ws-1/docs/a.pdf?v=${v}`;
  const viewer = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/0f6b-guid';
  const isWorkspacePdf = (url: string) => url.startsWith('canvas-file://ws-1/') && url.split('?')[0]!.endsWith('.pdf');
  const allowed = (fromUrl: string, toUrl: string, parentUrl: string | null = null) => pdfNavigationAllowed({ fromUrl, toUrl, parentUrl }, isWorkspacePdf);

  it("lets an app frame load a workspace PDF, a new version of it, and the viewer under it", () => {
    expect(allowed('', pdf())).toBe(true);
    expect(allowed('about:blank', pdf())).toBe(true);
    expect(allowed(pdf(1), pdf(2))).toBe(true);
    expect(allowed('', viewer, pdf())).toBe(true);
    expect(allowed('', `${viewer}-stream`, viewer)).toBe(true);
  });

  it('blocks other files, other workspaces, PDFs inside pages, the viewer elsewhere, and links out', () => {
    expect(allowed('', 'canvas-file://ws-1/a.png')).toBe(false);
    expect(allowed('', 'canvas-file://ws-2/a.pdf')).toBe(false);
    expect(allowed('', pdf(), 'workspace-web://page/aaa/index.html')).toBe(false);
    expect(allowed('workspace-web://page/aaa/index.html', pdf())).toBe(false);
    expect(allowed('', viewer)).toBe(false);
    expect(allowed('', viewer, 'workspace-web://page/aaa/index.html')).toBe(false);
    expect(allowed('', pdf(), viewer)).toBe(false);
    expect(allowed(viewer, 'https://example.com/', viewer)).toBe(false);
    expect(allowed(pdf(), 'https://example.com/')).toBe(false);
    expect(allowed(viewer, 'https://example.com/', pdf())).toBe(false);
    expect(allowed(pdf(), 'file:///etc/passwd')).toBe(false);
  });
});

describe('YouTube frame navigation', () => {
  const embed = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
  const allowed = (fromUrl: string, toUrl: string, parentUrl: string | null = null, insideYoutube = false) => youtubeNavigationAllowed({ fromUrl, toUrl, parentUrl, insideYoutube });

  it('lets an app frame load an embed, move to another embed, and YouTube load its own frames', () => {
    expect(allowed('', embed)).toBe(true);
    expect(allowed('about:blank', `${embed}?start=30`)).toBe(true);
    expect(allowed(embed, 'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa')).toBe(true);
    expect(allowed('', 'https://www.google.com/recaptcha/frame', embed, true)).toBe(true);
  });

  it('blocks other hosts, the watch page, embeds inside pages or PDFs, and non-https inside the player', () => {
    expect(allowed('', 'https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe(false);
    expect(allowed(embed, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(allowed('', 'https://example.com/')).toBe(false);
    expect(allowed('', embed, 'workspace-web://page/aaa/index.html')).toBe(false);
    expect(allowed('workspace-web://page/aaa/index.html', embed)).toBe(false);
    expect(allowed('', embed, 'canvas-file://ws-1/a.pdf')).toBe(false);
    expect(allowed('', 'http://example.com/', embed, true)).toBe(false);
    expect(allowed('', 'file:///etc/passwd', embed, true)).toBe(false);
  });
});

describe('inline HTML/CSS/JS sandbox', () => {
  it('serves self-contained inline HTML with strict offline CSP, blocks all other paths, enforces size limit, and revokes on unmount', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'notes-web-inline-'));
    try {
      const sb = createWebSandbox({
        workspaceId: () => 'ws-1',
        resolve: async () => {
          throw new Error('inline mount must never resolve disk paths');
        },
        caseInsensitive: false,
        textSizeLimitBytes: 128,
        reloadDebounceMs: 10,
        onChanged: () => {},
      });

      const html = '<!doctype html><html><body><h1>Inline</h1></body></html>';
      const mounted = sb.mountInline(html);
      expect(sb.isLive(mounted.token)).toBe(true);

      const ok = await sb.handle(new Request(mounted.url));
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toContain('text/html');
      expect(ok.headers.get('content-security-policy')).toBe(WEB_INLINE_CSP);
      expect(await ok.text()).toBe(html);

      const other = await sb.handle(new Request(webPageUrl(mounted.token, ['style.css'])));
      expect(other.status).toBe(403);

      expect(() => sb.mountInline('x'.repeat(200))).toThrow(/size limit/i);

      sb.unmount(mounted.token);
      expect(sb.isLive(mounted.token)).toBe(false);
      const gone = await sb.handle(new Request(mounted.url));
      expect(gone.status).toBe(403);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
