import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { type ActiveHistory, editorHistory, historySlot } from '../buffer-store/editor-history';

/**
 * Block: markdown-view. One undo history per Markdown file. Every open
 * Markdown editor on a file is a peer. They exchange CodeMirror's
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

interface HistorySeed {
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
