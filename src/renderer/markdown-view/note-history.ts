import { historyField, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { Compartment, EditorState, type StateCommand, Transaction, type TransactionSpec } from '@codemirror/state';
import type { BufferStore } from '../../contracts/buffer-store';
import type { LineEnding, WsPath } from '../../contracts/paths';
import { type ActiveHistory, editorHistory, historySlot } from '../buffer-store/editor-history';
import { CodeMirrorUndoBudget, codeMirrorHistoryBytes, emptyHistory, unlimitedHistory } from '../view-renderers/undo-budget';
import { textDiff } from './reload';

/**
 * Block: markdown-view. One undo history per Markdown file. Every open
 * editor and reading pane on a file is a peer. They exchange CodeMirror's
 * immutable history value, never an editor or its listeners.
 */
export interface HistoryPeer {
  text(): string;
  setText(text: string, clearHistory?: boolean): void;
  historySnapshot(): unknown;
  historyEstimate(): number;
  historyBytes(): number;
  restorePeerHistory(snapshot: unknown, bytes: number): void;
  trimHistory(limit: number): number;
  canUndo(): boolean;
  canRedo(): boolean;
}

export interface HistorySeed {
  previousHistory: unknown;
  previousHistoryBytes: number | undefined;
  reportHistory(bytes: number): void;
}

// Tree clicks can replace the tab entirely. Keep recent edits by file, scoped
// to this workspace session, without retaining editor DOM or writing to disk.
const histories = historySlot<unknown>('markdown');
interface OpenNote { peers: Set<HistoryPeer>; budget: ActiveHistory }
const mounted = new WeakMap<BufferStore, Map<WsPath, OpenNote>>();

/** Adds a peer that follows the buffer and the other peers. The last to leave caches the history. */
export function joinNoteHistory<T extends HistoryPeer>(buffers: BufferStore, path: WsPath, create: (seed: HistorySeed) => T) {
  const text = buffers.get(path)!.text;
  const open = mounted.get(buffers) ?? new Map<WsPath, OpenNote>();
  mounted.set(buffers, open);
  const existing = open.get(path);
  const peers = existing?.peers ?? new Set<HistoryPeer>();
  const budget = existing?.budget ?? editorHistory(buffers).track(path, limit => {
    const first = peers.values().next().value;
    if (!first) return 0;
    const bytes = first.trimHistory(limit);
    for (const peer of peers) if (peer !== first) peer.restorePeerHistory(first.historySnapshot(), bytes);
    return bytes;
  });
  open.set(path, { peers, budget });
  const matching = (text: string) => [...peers].find(peer => peer.text() === text);
  const openPeer = matching(text);
  const peer = create({
    previousHistory: openPeer?.historySnapshot() ?? histories.take(buffers, path, text),
    previousHistoryBytes: openPeer?.historyEstimate(),
    reportHistory: budget.update,
  });
  peers.add(peer);
  const unsubscribe = buffers.subscribe(path, event => {
    if (event.type === 'reloaded') peer.setText(event.newContent, true);
    // Another view of the same buffer edited it (a second pane, a board): this one follows, keeping its place.
    else if (event.type === 'changed' && event.buffer.text !== peer.text()) {
      const source = matching(event.buffer.text);
      peer.setText(event.buffer.text, !source);
      if (source) peer.restorePeerHistory(source.historySnapshot(), source.historyEstimate());
    }
  });
  return {
    peer,
    leave() {
      unsubscribe();
      peers.delete(peer);
      if (peers.size) return;
      open.delete(path);
      if (budget.release() && (peer.canUndo() || peer.canRedo())) {
        histories.save(buffers, path, peer.text(), peer.historySnapshot(), peer.historyBytes());
      }
    },
  };
}

/** CodeMirror counts CRLF as one position. Everything else maps one to one. */
const flat = (text: string) => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
function sourceOffset(source: string, at: number) {
  for (let crlf = source.indexOf('\r\n'); crlf >= 0 && crlf < at; crlf = source.indexOf('\r\n', crlf + 2)) at++;
  return at;
}

/** A reading pane's peer: the shared history with no editor on screen. */
export class ReadingHistory implements HistoryPeer {
  state: EditorState;
  private readonly slot = new Compartment();
  private readonly budget: CodeMirrorUndoBudget;

  constructor(
    private source: string, eol: LineEnding, seed: HistorySeed,
    private readonly write: (text: string) => void, private readonly onUpdate: () => void,
  ) {
    this.budget = new CodeMirrorUndoBudget(this.slot, seed.reportHistory);
    const { previousHistory } = seed;
    this.state = EditorState.create({ doc: source, extensions: [
      unlimitedHistory(),
      this.slot.of(previousHistory ? historyField.init(() => previousHistory) : []),
      eol === 'crlf' ? EditorState.lineSeparator.of('\r\n') : [],
    ] });
    if (previousHistory) this.budget.reset(seed.previousHistoryBytes ?? codeMirrorHistoryBytes(this.state));
  }

  private accept(tr: Transaction) {
    this.state = tr.state;
    this.budget.track({ transactions: [tr] });
    this.onUpdate();
  }

  dispatch(spec: TransactionSpec) {
    this.accept(this.state.update(spec));
  }

  private doc() {
    return this.state.doc.toString().replace(/\r/g, '\n');
  }

  private lines(text: string) {
    return text.split('\n').join(this.state.lineBreak);
  }

  private diff(text: string) {
    const change = textDiff(this.doc(), flat(text));
    return change && { ...change, insert: this.lines(change.insert) };
  }

  private publish(text: string) {
    this.source = text;
    this.write(text);
  }

  /** One undo step, whichever pane undoes it. */
  commit(text: string) {
    const changes = this.diff(text);
    if (changes) {
      // An editor that undoes this step puts its caret here.
      this.dispatch({ selection: { anchor: changes.from }, annotations: Transaction.addToHistory.of(false) });
      this.dispatch({ changes, annotations: isolateHistory.of('full') });
    }
    this.publish(text);
  }

  private step(command: StateCommand) {
    const before = this.doc();
    if (!command({ state: this.state, dispatch: tr => this.accept(tr) })) return false;
    const change = textDiff(before, this.doc());
    if (change) {
      // Splice the file's own text, so line endings elsewhere stay as they are.
      const { source } = this;
      this.publish(source.slice(0, sourceOffset(source, change.from)) + this.lines(change.insert) + source.slice(sourceOffset(source, change.to)));
    }
    return true;
  }

  undo() { return this.step(undo); }
  redo() { return this.step(redo); }
  canUndo() { return undoDepth(this.state) > 0; }
  canRedo() { return redoDepth(this.state) > 0; }

  text() { return this.source; }

  setText(text: string, clearHistory = false) {
    this.source = text;
    const changes = this.diff(text);
    this.dispatch({
      ...(changes ? { changes } : {}),
      ...(clearHistory ? { effects: this.slot.reconfigure(historyField.init(() => emptyHistory())) } : {}),
      annotations: Transaction.addToHistory.of(false),
    });
    if (clearHistory) this.budget.reset(0);
  }

  historySnapshot(): unknown { return this.state.field(historyField); }
  historyEstimate() { return this.budget.bytes; }
  historyBytes() { return codeMirrorHistoryBytes(this.state); }
  trimHistory(limit: number) { return this.budget.enforce(this, limit); }

  restorePeerHistory(snapshot: unknown, bytes: number) {
    this.dispatch({ effects: this.slot.reconfigure(historyField.init(() => snapshot)), annotations: isolateHistory.of('before') });
    this.budget.reset(bytes);
  }
}
