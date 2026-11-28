import type { LineEnding } from '../../contracts/paths';

/** md-bridge's `detectEol`, without pulling md-bridge's parser into the renderer bundle. */
export function detectEolOf(text: string): LineEnding {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  if (crlf === 0 && lf === 0) return 'none';
  if (crlf === 0) return 'lf';
  return lf === 0 ? 'crlf' : 'mixed';
}
