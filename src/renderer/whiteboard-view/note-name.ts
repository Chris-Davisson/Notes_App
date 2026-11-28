/** Longest note name taken from a card's first line. */
const MAX_NAME = 80;
/** Characters no file name may hold on Windows, macOS or Linux, and control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * A note's file name (without extension) from a card's text, for Extract to
 * Note File (Phase 2 decision 4): the first line with text, Markdown markers
 * and unsafe characters removed. "Untitled" when nothing is left.
 */
export function noteName(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const plain = line
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/[*_`~[\]]/g, '')
    .replace(UNSAFE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, MAX_NAME)
    .trim();
  return /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(plain) || plain === '' ? (plain === '' ? 'Untitled' : `${plain} note`) : plain;
}
