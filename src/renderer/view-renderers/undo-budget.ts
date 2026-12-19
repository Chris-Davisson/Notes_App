import { history, historyField } from '@codemirror/commands';
import { type Compartment, EditorState, type Extension, Transaction } from '@codemirror/state';
import type { EditorView, ViewUpdate } from '@codemirror/view';

/**
 * CodeMirror drops steps only past this depth, so in practice the byte budget
 * decides how much undo an open editor keeps.
 */
export const UNLIMITED_UNDO_STEPS = 1_000_000_000;

/** History with no step limit. Pair it with a `CodeMirrorUndoBudget`. */
export const unlimitedHistory = (): Extension => history({ minDepth: UNLIMITED_UNDO_STEPS });

interface HistoryJson {
  done: unknown[];
  undone: unknown[];
}

const historyJson = (state: EditorState) => state.toJSON({ history: historyField }).history as HistoryJson;
const jsonBytes = (value: unknown) => JSON.stringify(value).length * 2;

/** The serialized size of the editor's undo and redo stacks, as UTF-16 bytes. */
export const codeMirrorHistoryBytes = (state: EditorState): number => jsonBytes(historyJson(state));

/** Roughly what a transaction adds to undo: the inserted text and the deleted text kept to undo it. */
export function addedUndoBytes(tr: Transaction): number {
  if (!tr.docChanged || tr.annotation(Transaction.addToHistory) === false) return 0;
  let bytes = 64;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    bytes += 2 * (toA - fromA + inserted.length);
  });
  return bytes;
}

/**
 * The editor's history without its oldest undo steps, then its furthest redo
 * steps, until it fits `maxBytes`. Steps round-trip through JSON, so state
 * effects recorded with them are dropped; these editors record none. The
 * value is for `historyField.init`.
 */
export function trimmedHistory(state: EditorState, maxBytes: number): { value: unknown; bytes: number } {
  const json = historyJson(state);
  let bytes = jsonBytes(json);
  const done = [...json.done];
  const undone = [...json.undone];
  while (bytes > maxBytes && done.length) bytes -= jsonBytes(done.shift());
  while (bytes > maxBytes && undone.length) bytes -= jsonBytes(undone.shift());
  const holder = EditorState.fromJSON(
    { doc: '', selection: { ranges: [{ anchor: 0, head: 0 }], main: 0 }, history: { done, undone } },
    { extensions: unlimitedHistory() },
    { history: historyField },
  );
  return { value: holder.field(historyField), bytes };
}

/**
 * Keeps one open CodeMirror editor's undo under the workspace's editor undo
 * budget instead of a step count. Each edit adds an estimate. Once the
 * estimate passes the budget, the exact size is measured; if it is within a
 * tenth of the budget, the oldest steps go until a quarter of the budget is
 * free, so measuring and trimming stay rare. `slot` must be the compartment
 * holding the editor's `historyField.init`, if any.
 */
export class CodeMirrorUndoBudget {
  private estimate: number;
  private scheduled = false;
  private stopped = false;

  constructor(
    private readonly slot: Compartment,
    private readonly limit: () => number,
    estimate = 0,
  ) {
    this.estimate = estimate;
  }

  /** The current size estimate, for a peer pane that adopts this history. */
  get bytes(): number {
    return this.estimate;
  }

  /** Adopts a history whose size is already known. */
  reset(bytes: number) {
    this.estimate = bytes;
  }

  /** Call from an update listener. */
  track(update: ViewUpdate) {
    for (const tr of update.transactions) this.estimate += addedUndoBytes(tr);
    if (this.scheduled || this.estimate <= this.limit()) return;
    this.scheduled = true;
    // After the update finishes, as CodeMirror defers its own follow-up dispatches.
    void Promise.resolve().then(() => {
      this.scheduled = false;
      if (!this.stopped) this.enforce(update.view);
    });
  }

  /** Measures now and trims if the history is close to the budget. */
  enforce(view: EditorView) {
    const limit = this.limit();
    const exact = codeMirrorHistoryBytes(view.state);
    if (exact <= limit * 0.9) {
      this.estimate = exact;
      return;
    }
    const trimmed = trimmedHistory(view.state, Math.floor(limit * 0.75));
    this.estimate = trimmed.bytes;
    view.dispatch({ effects: this.slot.reconfigure(historyField.init(() => trimmed.value)) });
  }

  /** The editor is being destroyed: skip any pending trim. */
  stop() {
    this.stopped = true;
  }
}
