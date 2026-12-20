import { history, historyField, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { Compartment, EditorState, type StateCommand, Transaction, type TransactionSpec } from '@codemirror/state';
import type { EditorView, ViewUpdate } from '@codemirror/view';
import { EditorHistory } from '../buffer-store/editor-history';
import type { WsPath } from '../../contracts/paths';
import { describe, expect, it } from 'vitest';
import { addedUndoBytes, CodeMirrorUndoBudget, codeMirrorHistoryBytes, emptyHistory, trimmedHistory, unlimitedHistory } from './undo-budget';

/** Appends `${i},` for each i, every append its own undo step. */
function steps(state: EditorState, from: number, to: number): EditorState {
  for (let i = from; i < to; i++) {
    state = state.update({ changes: { from: state.doc.length, insert: `${i},` }, annotations: isolateHistory.of('full') }).state;
  }
  return state;
}

const run = (state: EditorState, command: StateCommand, times = 1) => {
  for (let i = 0; i < times; i++) command({ state, dispatch: (tr) => (state = tr.state) });
  return state;
};

const written = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `${from + i},`).join('');

function withSlot() {
  const slot = new Compartment();
  return { slot, state: EditorState.create({ extensions: [unlimitedHistory(), slot.of([])] }) };
}

/** Enough of an EditorView for the budget: state, and dispatch feeding updates back to it. */
function fakeView(state: EditorState, budget: () => CodeMirrorUndoBudget) {
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec | Transaction) {
      const tr = spec instanceof Transaction ? spec : state.update(spec);
      state = tr.state;
      budget().track({ transactions: [tr], view } as unknown as ViewUpdate);
    },
  };
  return view as unknown as EditorView;
}

function monitored(slot: Compartment, state: EditorState, limit: number) {
  const cache = new EditorHistory();
  cache.resize(limit);
  const active = cache.track('note.md' as WsPath, bytes => budget.enforce(view, bytes));
  const budget = new CodeMirrorUndoBudget(slot, active.update);
  const view = fakeView(state, () => budget);
  return { view, budget, stop: active.release };
}

describe('CodeMirror undo budget', () => {
  it('keeps every step, where CodeMirror alone keeps about 100', () => {
    expect(undoDepth(steps(EditorState.create({ extensions: history() }), 0, 300))).toBeLessThan(130);
    expect(undoDepth(steps(EditorState.create({ extensions: unlimitedHistory() }), 0, 300))).toBe(300);
  });

  it('counts edits that undo can reverse, not those kept out of history', () => {
    const state = EditorState.create({ doc: 'abc', extensions: unlimitedHistory() });
    expect(addedUndoBytes(state.update({ changes: { from: 0, to: 3, insert: 'xy' } }))).toBe(64 + 2 * 5);
    expect(addedUndoBytes(state.update({ changes: { from: 0, insert: 'x' }, annotations: Transaction.addToHistory.of(false) }))).toBe(0);
    expect(addedUndoBytes(state.update({ selection: { anchor: 1 } }))).toBe(0);
  });

  it('trims the oldest undo steps to fit and keeps the newest working', () => {
    const start = withSlot();
    const { slot } = start;
    let { state } = start;
    state = steps(state, 0, 200);
    const before = codeMirrorHistoryBytes(state);
    const trimmed = trimmedHistory(state, before / 2);
    state = state.update({ effects: slot.reconfigure(historyField.init(() => trimmed.value)) }).state;
    const kept = undoDepth(state);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(200);
    expect(codeMirrorHistoryBytes(state)).toBeLessThanOrEqual(trimmed.bytes);
    expect(trimmed.bytes).toBeLessThanOrEqual(before / 2);
    // Undoing everything left stops where the dropped steps began.
    expect(run(state, undo, kept).doc.toString()).toBe(written(0, 200 - kept));
  });

  it('drops the furthest redo steps only once no undo step is left', () => {
    const start = withSlot();
    const { slot } = start;
    let { state } = start;
    state = run(steps(state, 0, 50), undo, 50);
    expect(state.doc.toString()).toBe('');
    const trimmed = trimmedHistory(state, codeMirrorHistoryBytes(state) / 2);
    state = state.update({ effects: slot.reconfigure(historyField.init(() => trimmed.value)) }).state;
    expect(redoDepth(state)).toBeLessThan(50);
    expect(run(state, redo).doc.toString()).toBe('0,');
  });

  it('measures after the update and trims to three quarters of the budget once near it', async () => {
    const { slot, state } = withSlot();
    const limit = 4000;
    const { view, budget } = monitored(slot, state, limit);
    for (let i = 0; i < 200; i++) {
      view.dispatch({ changes: { from: view.state.doc.length, insert: `${i},` }, annotations: isolateHistory.of('full') });
    }
    await Promise.resolve();
    expect(codeMirrorHistoryBytes(view.state)).toBeLessThanOrEqual(limit);
    expect(budget.bytes).toBeLessThanOrEqual(limit * 0.75);
    expect(undoDepth(view.state)).toBeGreaterThan(0);
  });

  it('leaves a history well under the budget alone, and skips a trim after stop', async () => {
    const roomy = withSlot();
    const { view } = monitored(roomy.slot, roomy.state, 1_000_000);
    for (let i = 0; i < 200; i++) view.dispatch({ changes: { from: view.state.doc.length, insert: `${i},` }, annotations: isolateHistory.of('full') });
    await Promise.resolve();
    expect(undoDepth(view.state)).toBe(200);

    const tight = withSlot();
    const { view: closing, stop } = monitored(tight.slot, tight.state, 100);
    for (let i = 0; i < 50; i++) closing.dispatch({ changes: { from: closing.state.doc.length, insert: `${i},` }, annotations: isolateHistory.of('full') });
    stop();
    await Promise.resolve();
    expect(undoDepth(closing.state)).toBe(50);
  });

  it('clears undo and redo stacks on external reload without altering the document', () => {
    const start = withSlot();
    const { slot } = start;
    let { state } = start;
    state = run(steps(state, 0, 5), undo, 2);
    expect(undoDepth(state)).toBe(3);
    expect(redoDepth(state)).toBe(2);
    state = state.update({
      changes: { from: 0, to: state.doc.length, insert: 'reloaded' },
      effects: slot.reconfigure(historyField.init(() => emptyHistory())),
      annotations: Transaction.addToHistory.of(false),
    }).state;
    expect(state.doc.toString()).toBe('reloaded');
    expect(undoDepth(state)).toBe(0);
    expect(redoDepth(state)).toBe(0);
  });
});
