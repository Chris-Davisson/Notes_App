import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import { Access } from '../access';
import { createMediaHandler, isWorkspacePdfUrl, mediaTypeOf } from '.';

let dir: string;
let access: Access;
let handler: (request: Request) => Promise<Response>;
const ID = 'id-1';
const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'media-'));
  await mkdir(join(dir, 'ws', 'media', 'with space'), { recursive: true });
  await writeFile(join(dir, 'ws', 'media', 'clip.mp4'), BYTES);
  await writeFile(join(dir, 'ws', 'media', 'with space', 'pic é.png'), BYTES.subarray(0, 10));
  await writeFile(join(dir, 'ws', 'media', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await writeFile(join(dir, 'ws', 'media', 'empty.png'), '');
  await writeFile(join(dir, 'ws', 'media', 'doc.pdf'), BYTES);
  await writeFile(join(dir, 'ws', 'note.md'), '# note');
  await mkdir(join(dir, 'outside'));
  await writeFile(join(dir, 'outside', 'secret.png'), 'secret');
  access = await Access.create({ registryFile: join(dir, 'app', 'workspaces.json'), caseInsensitive: false, newId: () => ID });
  await access.open(join(dir, 'ws'));
  handler = createMediaHandler({ workspaceId: () => access.workspace?.id ?? null, resolve: (p) => access.resolve(p) });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') => handler(new Request(mediaUrl(ID, path as WsPath, 1), { method, headers }));

describe('media-protocol', () => {
  it('streams a whole file with its type, and encodes any path segment', async () => {
    const res = await get('media/clip.mp4');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(BYTES);
    const spaced = await get('media/with space/pic é.png');
    expect(spaced.status).toBe(200);
    expect((await spaced.arrayBuffer()).byteLength).toBe(10);
  });

  it('answers Range requests: start-end, open-ended, suffix, and unsatisfiable', async () => {
    const part = await get('media/clip.mp4', { Range: 'bytes=10-19' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/1000');
    expect(part.headers.get('content-length')).toBe('10');
    expect(Buffer.from(await part.arrayBuffer())).toEqual(BYTES.subarray(10, 20));

    const open = await get('media/clip.mp4', { Range: 'bytes=990-' });
    expect(open.headers.get('content-range')).toBe('bytes 990-999/1000');
    expect(Buffer.from(await open.arrayBuffer())).toEqual(BYTES.subarray(990));

    const suffix = await get('media/clip.mp4', { Range: 'bytes=-5' });
    expect(suffix.headers.get('content-range')).toBe('bytes 995-999/1000');

    const clamped = await get('media/clip.mp4', { Range: 'bytes=995-5000' });
    expect(clamped.headers.get('content-range')).toBe('bytes 995-999/1000');

    const bad = await get('media/clip.mp4', { Range: 'bytes=2000-' });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe('bytes */1000');

    const head = await get('media/clip.mp4', { Range: 'bytes=0-99' }, 'HEAD');
    expect(head.status).toBe(206);
    expect(head.headers.get('content-length')).toBe('100');
    expect(head.body).toBeNull();
  });

  it('denies paths outside the workspace, another workspace, and types off the allowlist', async () => {
    // The URL parser folds `..` away, so this asks for `outside/secret.png` inside the workspace.
    expect((await get('../outside/secret.png')).status).toBe(403);
    expect((await handler(new Request(`canvas-file://${ID}/..%2Foutside%2Fsecret.png`))).status).toBe(400);
    expect((await handler(new Request(mediaUrl('other-id', 'media/clip.mp4' as WsPath)))).status).toBe(403);
    expect((await get('note.md')).status).toBe(415);
    expect((await get('media/missing.png')).status).toBe(403);
    expect((await get('media')).status).toBe(415);
    expect((await get('media/clip.mp4', {}, 'POST')).status).toBe(405);
    access.close();
    expect((await get('media/clip.mp4')).status).toBe(403);
  });

  it('denies a symlink that leaves the workspace', async () => {
    try {
      await symlink(join(dir, 'outside'), join(dir, 'ws', 'link'), 'junction');
    } catch {
      return; // Symlinks need privileges on some Windows setups.
    }
    expect((await get('link/secret.png')).status).toBe(403);
  });

  it('keeps SVG inert and serves an empty file', async () => {
    const svg = await get('media/icon.svg');
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(svg.headers.get('content-security-policy')).toContain('sandbox');
    const empty = await get('media/empty.png', { Range: 'bytes=0-10' });
    expect(empty.status).toBe(200);
    expect(empty.headers.get('content-length')).toBe('0');
  });

  it('streams a PDF with Range, sandboxed', async () => {
    const pdf = await get('media/doc.pdf', { Range: 'bytes=0-9' });
    expect(pdf.status).toBe(206);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-security-policy')).toBe('sandbox');
    expect(pdf.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await pdf.arrayBuffer())).toEqual(BYTES.subarray(0, 10));
  });

  it('recognizes a PDF URL of the open workspace only', () => {
    expect(isWorkspacePdfUrl(mediaUrl(ID, 'media/doc.pdf' as WsPath, 1), ID)).toBe(true);
    expect(isWorkspacePdfUrl(mediaUrl(ID, 'media/DOC.PDF' as WsPath), ID.toUpperCase())).toBe(true);
    expect(isWorkspacePdfUrl(mediaUrl(ID, 'media/clip.mp4' as WsPath), ID)).toBe(false);
    expect(isWorkspacePdfUrl(mediaUrl('other', 'media/doc.pdf' as WsPath), ID)).toBe(false);
    expect(isWorkspacePdfUrl(mediaUrl(ID, 'media/doc.pdf' as WsPath), null)).toBe(false);
    expect(isWorkspacePdfUrl('workspace-web://page/aaa/doc.pdf', ID)).toBe(false);
  });

  it('knows its media types by extension, case-insensitively', () => {
    expect(mediaTypeOf('a/B.PNG')).toBe('image/png');
    expect(mediaTypeOf('a.b/c')).toBeUndefined();
    expect(mediaTypeOf('page.html')).toBeUndefined();
  });
});
