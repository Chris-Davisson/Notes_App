/** Approximate prose words. Ignore task/list markers, Markdown link destinations
 * and punctuation. Treat a hyphenated word or contraction as a single word. */
export function countWords(text: string): number {
  const prose = text
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/\[\[[^|\]\n]+\|/g, '[[');
  return prose.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu)?.length ?? 0;
}
