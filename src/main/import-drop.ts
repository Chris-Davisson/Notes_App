import { lookup } from 'node:dns/promises';
import { lstat, realpath } from 'node:fs/promises';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { basename, isAbsolute } from 'node:path';
import ipaddr from 'ipaddr.js';
import type { WsPath } from '../contracts/paths';
import { DROP_IMAGE_LIMIT, type DropResult, type DropSource } from '../contracts/write-path';
import { behavior } from '../shared/config';
import { createIgnoreMatcher, isWriteTemp } from '../shared/ignore';
import { isSafeFileName, toWsPath, wsJoin, wsPathFromAbsolute } from '../shared/workspace-path';
import type { WritePath } from './write-path';

function imageExtension(data: Buffer): string {
  const head = data.toString('latin1', 0, 32);
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (head.startsWith('\xff\xd8\xff')) return 'jpg';
  if (/^GIF8[79]a/.test(head)) return 'gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp';
  if (/^....ftypavi[fs]/s.test(head)) return 'avif';
  if (head.startsWith('BM')) return 'bmp';
  if (head.startsWith('\x00\x00\x01\x00')) return 'ico';
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:(?:<!--[^]*?-->|<!DOCTYPE svg[^>]*>)\s*)*<svg[\s/>]/i.test(data.toString('utf8', 0, 8192))) return 'svg';
  throw new Error('The drop did not contain a supported image. Try dragging the image itself.');
}

export function droppedImage(name: string, data: Uint8Array) {
  if (data.byteLength > DROP_IMAGE_LIMIT) throw new Error('Dropped image exceeds 32 MB.');
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const ext = imageExtension(bytes);
  const stem = name.replace(/\.[^.]*$/, '').replace(/^\.+/, '').trim().slice(0, 100);
  const file = (stem || 'image') + '.' + ext;
  return { name: isSafeFileName(file) ? file : 'image.' + ext, bytes };
}

/** Anonymous, bounded downloads. Pin the checked address for each redirect, including direct IP URLs. */
async function download(url: URL, signal: AbortSignal, hops = 0): Promise<ReturnType<typeof droppedImage>> {
  if (hops > 5 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Unsupported image address.');
  }
  const { address, family } = await lookup(url.hostname.replace(/^\[|\]$/g, ''));
  if (ipaddr.process(address).range() !== 'unicast') throw new Error('Only public image addresses can be imported.');
  const get = url.protocol === 'https:' ? httpsGet : httpGet;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, {
      signal, agent: false, family, lookup: (_host, _opts, done) => done(null, address, family),
      headers: { Accept: 'image/*' },
    }, resolve).on('error', reject);
  });
  const status = response.statusCode ?? 0;
  if (status !== 200) {
    response.destroy();
    if (status >= 300 && status < 400 && response.headers.location) {
      return download(new URL(response.headers.location, url), signal, hops + 1);
    }
    throw new Error('Image download failed (HTTP ' + status + ').');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > DROP_IMAGE_LIMIT) throw new Error('Dropped image exceeds 32 MB.');
    chunks.push(chunk);
  }
  let name = 'image';
  try { name = decodeURIComponent(basename(url.pathname)); } catch { /* Use the fallback name. */ }
  return droppedImage(name, Buffer.concat(chunks));
}

async function browserImage(source: Exclude<DropSource, { kind: 'native' }>) {
  if (source.kind === 'bytes') return droppedImage(source.name, source.bytes);
  if (source.kind !== 'url') throw new Error('Unknown drop.');
  if (/^data:image\//i.test(source.url)) {
    const comma = source.url.indexOf(',');
    if (comma < 0 || source.url.length > DROP_IMAGE_LIMIT * 2) throw new Error('Invalid or oversized image.');
    const body = source.url.slice(comma + 1);
    return droppedImage('image', /;base64$/i.test(source.url.slice(0, comma)) ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body)));
  }
  return download(new URL(source.url), AbortSignal.timeout(20000));
}

export async function importDrop(
  dir: WsPath, source: DropSource, root: string, caseInsensitive: boolean,
  writer: Pick<WritePath, 'importFile'>, trash: (path: string) => Promise<void>,
): Promise<DropResult> {
  const parent = toWsPath(dir);
  const ignored = createIgnoreMatcher(behavior('watcherIgnoreGlobs'));
  let name: string;
  let content: string | Uint8Array;
  let finishMove: (() => Promise<void>) | undefined;
  if (source.kind === 'native') {
    const path = source.file;
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Invalid dropped file.');
    const before = await lstat(path);
    if (!before.isFile()) throw new Error('Drop regular files, not folders or shortcuts.');
    const existing = wsPathFromAbsolute(root, await realpath(path), caseInsensitive);
    if (existing) return { path: existing, existing: true };
    name = basename(path);
    content = path;
    if (source.move) finishMove = async () => {
      const after = await lstat(path);
      if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeMs !== after.ctimeMs || before.size !== after.size) {
        throw new Error('Source changed during the move.');
      }
      await trash(path);
    };
  } else {
    const image = await browserImage(source);
    name = image.name;
    content = image.bytes;
  }
  if (!isSafeFileName(name) || isWriteTemp(name) || ignored(wsJoin(parent, name))) throw new Error('Unsupported or ignored file name: ' + name);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const suffix = name.slice(stem.length);
  for (let i = 1; i <= 1000; i++) {
    const path = wsJoin(parent, i === 1 ? name : stem + ' ' + i + suffix);
    const result = await writer.importFile(path, content);
    if (!result.ok) {
      if (result.reason === 'exists') continue;
      throw new Error('message' in result ? result.message : result.reason);
    }
    try { await finishMove?.(); }
    catch { return { path, warning: 'Copied to ' + path + '. The original could not be moved and was left in place.' }; }
    return { path };
  }
  throw new Error('Could not find an unused name for ' + name);
}
