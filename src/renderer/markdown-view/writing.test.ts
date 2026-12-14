import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { countWords } from '../view-renderers/count-words';
import { wordCount } from './writing';

describe('writing status', () => {
  it('counts prose, links and tasks without their destinations or markers', () => {
    expect(countWords('## A walk\n\n- [x] Read [the map](./secret%20path.md)\n1. Visit [[Notes|the café]]')).toBe(8);
    expect(countWords("Sailor’s log — real-world, 2026!")).toBe(4);
    expect(countWords('  ## ... 💭')).toBe(0);
  });

  it('updates counts across edits, line breaks, joined words and multi-cursor changes', () => {
    let state = EditorState.create({ doc: 'northgate\n\nblue water\nthe end', extensions: [wordCount] });
    expect(state.field(wordCount)).toBe(5);
    for (const changes of [
      [{ from: 5, insert: '\n' }, { from: 7, insert: ' ' }, { from: 16, insert: ' deep ' }],
      [{ from: 5, to: 6 }, { from: 8, to: 13, insert: 'new\nline\n' }],
      [{ from: 0, to: 11, insert: 'one' }], [{ from: 0, insert: '\n' }],
    ]) {
      state = state.update({ changes }).state;
      expect(state.field(wordCount)).toBe(countWords(state.doc.toString()));
    }
    state = state.update({ changes: { from: 0, to: state.doc.length } }).state;
    expect(state.field(wordCount)).toBe(0);
  });
});
