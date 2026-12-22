import { history, historyField } from '@codemirror/commands';
import { type Compartment, EditorState, type Extension, Transaction, type TransactionSpec } from '@codemirror/state';

/**
 * CodeMirror drops steps only past this depth, so in practice the byte budget
 * decides how much undo an open editor keeps.
 */
export const UNLIMITED_UNDO_STEPS = 1_000_000_000;

/** History with no step limit. Pair it with a `CodeMirrorUndoBudget`. */
export const unlimitedHistory = (): Extension => history({ minDepth: UNLIMITED_UNDO_STEPS });

/** An empty CodeMirror history value for `historyField.init` (clears stale undo/redo). */
export const emptyHistory = (): unknown => EditorState.create({ extensions: unlimitedHistory() }).field(historyField);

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
  const cut = (steps: unknown[]) => {
    let start = 0;
    while (bytes > maxBytes && start < steps.length) {
      bytes -= jsonBytes(steps[start++]) + (start < steps.length ? 2 : 0);
    }
    return steps.slice(start);
  };
  const done = cut(json.done);
  const undone = cut(json.undone);
  const holder = EditorState.fromJSON(
    { doc: '', selection: { ranges: [{ anchor: 0, head: 0 }], main: 0 }, history: { done, undone } },
    { extensions: unlimitedHistory() },
    { history: historyField },
  );
  return { value: holder.field(historyField), bytes: done.length || undone.length ? bytes : 0 };
}

/**
 * Report estimated growth during edits. Measure the stack only on budget
 * pressure or close. A cut leaves some room for further edits.
 */
export class CodeMirrorUndoBudget {
  bytes = 0;

  constructor(private readonly slot: Compartment, private readonly report: (bytes: number) => void) {}

  reset(bytes: number) {
    this.bytes = bytes;
    this.report(bytes);
  }

  track(update: { readonly transactions: readonly Transaction[] }) {
    let added = 0;
    for (const tr of update.transactions) added += addedUndoBytes(tr);
    if (added) this.reset(this.bytes + added);
  }

  enforce(view: { readonly state: EditorState; dispatch(spec: TransactionSpec): void }, limit: number) {
    const exact = codeMirrorHistoryBytes(view.state);
    if (exact <= limit) return this.bytes = exact;
    const trimmed = trimmedHistory(view.state, Math.floor(limit * 0.75));
    this.bytes = trimmed.bytes;
    view.dispatch({ effects: this.slot.reconfigure(historyField.init(() => trimmed.value)) });
    return this.bytes;
  }
}
