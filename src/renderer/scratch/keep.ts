import { isSafeFileName, toWsPath } from '../../shared/workspace-path';
import type { MutationResult } from '../../contracts/write-path';
import type { WsPath } from '../../contracts/paths';

export function stem(body: string) {
  const first = body.trimStart().split(/\r?\n|\r/, 1)[0]!;
  const clean = first
    .normalize('NFC')
    .replace(/^\s*(?:#{1,6}|>|[-+*]|\d+[.)])\s+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>|[*~`#]|__|^_|_$/g, '')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '');
  // Bound UTF-8 bytes without splitting a surrogate pair, leaving room for suffixes.
  const value = Array.from(clean)
    .slice(0, 56)
    .join('')
    .replace(/[. ]+$/, '');
  return isSafeFileName(value) && !/^(?:com|lpt)[¹²³](?:\.|$)/i.test(value) ? value : 'Scratch';
}
export async function keep(body: string, create: (path: WsPath, text: string) => Promise<MutationResult>) {
  const name = stem(body);
  for (let n = 1; ; n++) {
    const path = toWsPath(name + (n === 1 ? '' : ' ' + n) + '.md');
    const result = await create(path, body);
    if (result.ok) return path;
    if (result.reason !== 'exists') throw new Error(result.reason === 'conflict' ? 'File changed' : (result.message ?? result.reason));
  }
}
