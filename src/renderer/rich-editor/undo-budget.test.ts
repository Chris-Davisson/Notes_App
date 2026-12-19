import { closeHistory, history, undoDepth } from 'prosemirror-history';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { editorTextSchema } from './schema';
import { undoCutDepth, unlimitedHistory } from './surface';

const edit = (state: EditorState, text: string, times = 1) => {
  for (let i = 0; i < times; i++) state = state.apply(closeHistory(state.tr.insertText(text)));
  return state;
};

describe('Rich undo budget', () => {
  it('keeps every step until a shallower history plugin is swapped in, which cuts the oldest on the next edit', () => {
    let state = edit(EditorState.create({ schema: editorTextSchema, plugins: [unlimitedHistory()] }), 'x', 150);
    expect(undoDepth(state)).toBe(150);
    // The surface swaps plugins with the same key: the history itself survives the swap.
    state = state.reconfigure({ plugins: [history({ depth: 40 })] });
    expect(undoDepth(state)).toBe(150);
    state = edit(state, 'y');
    expect(undoDepth(state)).toBe(40);
    state = edit(state.reconfigure({ plugins: [unlimitedHistory()] }), 'z', 30);
    expect(undoDepth(state)).toBe(70);
  });

  it('plans a cut to about three quarters of the budget, and none ProseMirror would not make', () => {
    expect(undoCutDepth(100, 2000, 1000)).toBe(37);
    expect(undoCutDepth(100, 900, 1000)).toBeNull();
    // Ten steps over budget would cut fewer than ProseMirror's batch of 21.
    expect(undoCutDepth(10, 2000, 1000)).toBeNull();
  });
});
