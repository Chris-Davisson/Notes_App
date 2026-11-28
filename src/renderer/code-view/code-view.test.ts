import { describe, expect, it } from 'vitest';
import { applyReload, type ReloadTarget } from './reload';

function fakeEditor(initial: string) {
  const calls: string[] = [];
  const state = { value: initial, undo: ['typed'], view: { line: 7 } as { line: number } | null };
  const target: ReloadTarget<{ line: number }> = {
    saveViewState: () => (calls.push('save'), state.view),
    restoreViewState: (v) => {
      calls.push('restore');
      state.view = v;
    },
    setValue: (t) => {
      calls.push(`set:${guard.applying}`);
      state.value = t;
      state.undo = [];
    },
    getValue: () => state.value,
  };
  const guard = { applying: false };
  return { target, state, calls, guard };
}

describe('code-view reload', () => {
  it('replaces content, keeps the view state, clears undo, and marks the change as not the user', () => {
    const { target, state, calls, guard } = fakeEditor('old');
    applyReload(target, 'new', guard);
    expect(state).toEqual({ value: 'new', undo: [], view: { line: 7 } });
    expect(calls).toEqual(['save', 'set:true', 'restore']);
    expect(guard.applying).toBe(false);
  });

  it('does nothing when the content is already current', () => {
    const { target, calls, guard } = fakeEditor('same');
    applyReload(target, 'same', guard);
    expect(calls).toEqual([]);
  });
});
