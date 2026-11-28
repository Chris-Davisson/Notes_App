import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

const BYTE_RANGE = /^bytes=(\d*)-(\d*)$/;

/**
 * A file streamed from disk with HTTP Range: `bytes=a-b`, `a-` and `-n` answer
 * 206, an unsatisfiable range 416, HEAD headers only. Nothing is read into
 * memory. Shared by media-protocol and web-sandbox; not a block.
 */
export function fileResponse(request: Request, absolute: string, size: number, baseHeaders: Record<string, string>): Response {
  const headers: Record<string, string> = { ...baseHeaders, 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = size - 1;
  let status = 200;
  const match = BYTE_RANGE.exec(request.headers.get('range')?.trim() ?? '');
  if (match && size > 0 && (match[1] !== '' || match[2] !== '')) {
    if (match[1] === '') {
      start = Math.max(size - Number(match[2]), 0);
    } else {
      start = Number(match[1]);
      if (match[2] !== '') end = Math.min(Number(match[2]), size - 1);
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(size === 0 ? 0 : end - start + 1);

  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
  const body = Readable.toWeb(createReadStream(absolute, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}
