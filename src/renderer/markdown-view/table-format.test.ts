import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { markdownSyntax } from './syntax';
import { displayWidth, formatTable } from './table-format';
import { tidyChanges } from './table-tidy';

describe('formatTable', () => {
  it('pads every column to its widest cell, with one dash per character', () => {
    expect(formatTable(['| River | Country | Height |', '| --- | --- | --- |', '| Qiantang | China | 9 m |', '|Severn|UK|2 m|'])).toEqual([
      '| River    | Country | Height |',
      '| -------- | ------- | ------ |',
      '| Qiantang | China   | 9 m    |',
      '| Severn   | UK      | 2 m    |',
    ]);
  });

  it('keeps alignment colons and pads toward them', () => {
    expect(formatTable(['a|b|c', ':-|:-:|-:', 'left|mid|right'])).toEqual([
      '| a    |  b  |     c |',
      '| :--- | :-: | ----: |',
      '| left | mid | right |',
    ]);
  });

  it('keeps escaped pipes, indentation, short rows and extra cells', () => {
    expect(formatTable(['  | a \\| b | c |', '  |---|---|', '  | x |', '  | 1 | 2 | 3 |'])).toEqual([
      '  | a \\| b | c   |',
      '  | ------ | --- |',
      '  | x      |     |',
      '  | 1      | 2   | 3 |',
    ]);
  });

  it('recognizes a closing pipe after an escaped backslash', () => {
    expect(formatTable(['| a | b |', '|---|---|', '| c | d\\\\|'])?.[2]).toBe('| c   | d\\\\ |');
  });

  it('counts wide characters as two columns', () => {
    expect(displayWidth('日本')).toBe(4);
    expect(displayWidth('é')).toBe(1);
    expect(formatTable(['| 日本 | x |', '|-|-|'])).toEqual(['| 日本 | x   |', '| ---- | --- |']);
  });

  it('leaves text that is not a table alone', () => {
    expect(formatTable(['| a | b |'])).toBeNull();
    expect(formatTable(['| a | b |', '| text | here |'])).toBeNull();
    expect(formatTable(['| a | b |', '| --- |'])).toBeNull();
  });

  it('is stable: a lined-up table stays the same', () => {
    const once = formatTable(['| a | bb |', '|:-|-:|', '| ccc | d |'])!;
    expect(formatTable(once)).toEqual(once);
  });
});

describe('tidyChanges', () => {
  const state = (doc: string, eol = '\n') =>
    EditorState.create({ doc, extensions: [markdownSyntax(), ...(eol === '\r\n' ? [EditorState.lineSeparator.of('\r\n')] : [])] });

  it('rewrites only the table lines that change, keeping CRLF line breaks', () => {
    const doc = 'Intro\r\n\r\n| a | bb |\r\n| --- | --- |\r\n| ccc | d |\r\n\r\nAfter';
    const s = state(doc, '\r\n');
    ensureSyntaxTree(s, s.doc.length, 5000);
    // Positions count a line break as one character whatever the separator.
    const from = s.doc.line(3).from;
    const next = s.update({ changes: tidyChanges(s, { from, to: s.doc.line(5).to }) }).state;
    expect(next.sliceDoc()).toBe('Intro\r\n\r\n| a   | bb  |\r\n| --- | --- |\r\n| ccc | d   |\r\n\r\nAfter');
    expect(tidyChanges(next, { from, to: s.doc.line(5).to })).toEqual([]);
  });
});
