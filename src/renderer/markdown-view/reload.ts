/**
 * Block: markdown-view. Outside text applied as the one change that turns
 * the old text into the new: the common prefix and suffix stay, so the caret,
 * the selection and undo history around them are kept (VISION Clarification
 * 1, "External reloads keep your place").
 */
export function textDiff(oldText: string, newText: string): { from: number; to: number; insert: string } | null {
  if (oldText === newText) return null;
  const max = Math.min(oldText.length, newText.length);
  let start = 0;
  while (start < max && oldText.charCodeAt(start) === newText.charCodeAt(start)) start++;
  // Never split a surrogate pair.
  if (start > 0 && isHigh(oldText.charCodeAt(start - 1))) start--;
  let end = 0;
  while (end < max - start && oldText.charCodeAt(oldText.length - 1 - end) === newText.charCodeAt(newText.length - 1 - end)) end++;
  if (end > 0 && isLow(oldText.charCodeAt(oldText.length - end))) end--;
  return { from: start, to: oldText.length - end, insert: newText.slice(start, newText.length - end) };
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
