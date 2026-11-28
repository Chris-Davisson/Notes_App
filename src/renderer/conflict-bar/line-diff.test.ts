import { describe, expect, it } from 'vitest';
import { changedLines, lineDiff } from './line-diff';

describe('normalization bar diff', () => {
  it('shows changed lines with context and collapses the rest', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].join('\n');
    const after = ['a', 'b', 'c', 'd', 'E', 'f', 'g', 'h'].join('\n');
    const d = lineDiff(before, after);
    expect(d.map((l) => `${l.kind[0]}${l.text}`)).toEqual(['g…', 'sc', 'sd', 're', 'aE', 'sf', 'sg', 'g…']);
    expect(changedLines(d)).toBe(2);
  });

  it('treats CRLF and LF lines alike', () => {
    expect(changedLines(lineDiff('a\r\nb', 'a\nb'))).toBe(0);
  });
});
