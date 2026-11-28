import type { FileStat, Unsubscribe, WsPath } from './paths';

/**
 * Block: watcher (main). One recursive watcher per workspace, ignore globs from
 * `config/behavior.json#watcherIgnoreGlobs`, self-write suppression (VISION Clarification 4).
 */
export type FileChange =
  | { type: 'create'; stat: FileStat }
  | { type: 'update'; stat: FileStat }
  | { type: 'delete'; path: WsPath };

/** What the write path expects the watcher to see for its own mutation. */
export type ExpectedSelfChange =
  | { type: 'present'; path: WsPath; mtimeMs: number; size: number }
  | { type: 'absent'; path: WsPath };

export interface Watcher {
  /** Changes not caused by this app, batched per watcher tick. */
  onExternalChanges(listener: (changes: FileChange[]) => void): Unsubscribe;
  /** Called by write-path after each mutation; a matching event is dropped. */
  expectSelfChange(change: ExpectedSelfChange): void;
}

export interface WatcherEvents {
  'watcher:externalChanges': [changes: FileChange[]];
}
