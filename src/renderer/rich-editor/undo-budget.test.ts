import { closeHistory, history, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { editorTextSchema } from './schema';
import { resetHistory, undoCutDepth, unlimitedHistory } from './surface';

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

  it('releases an oversized short stack including redo without changing the current document or selection', () => {
    const plugin = unlimitedHistory();
    let state = edit(EditorState.create({ schema: editorTextSchema, plugins: [plugin] }), 'abc', 3);
    undo(state, tr => { state = state.apply(tr); });
    expect(redoDepth(state)).toBe(1);
    const cleared = resetHistory(state, plugin);
    expect(cleared.doc).toBe(state.doc);
    expect(cleared.selection.eq(state.selection)).toBe(true);
    expect(undoDepth(cleared)).toBe(0);
    expect(redoDepth(cleared)).toBe(0);
    expect(undoDepth(edit(cleared, 'z'))).toBe(1);
  });
});
