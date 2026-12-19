import type { FileStat, LineEnding, Unsubscribe, WsPath } from './paths';

/**
 * Block: buffer-store (renderer). One FileBuffer per open path (VISION Clarifications 1, 3, 4).
 * A buffer turns dirty only from `edit` with origin 'user'. Loading and reloads never dirty it.
 */
export type BufferState = 'clean' | 'dirty' | 'saving' | 'conflict' | 'readOnly';

export interface FileBuffer {
  path: WsPath;
  text: string;
  /** Text as last read from or written to disk. */
  diskText: string;
  diskMtimeMs: number;
  diskHash?: string;
  bom: boolean;
  eol: LineEnding;
  state: BufferState;
  /** Most recent save, editor flush or recovery failure. Cleared after a successful retry. */
  saveError?: string;
  /** Set when state is 'readOnly'. */
  readOnlyReason?: 'tooLarge' | 'binary' | 'original';
}

export type EditOrigin = 'user' | 'load' | 'reload';

export type BufferEvent =
  | { type: 'opened'; buffer: FileBuffer }
  | { type: 'changed'; buffer: FileBuffer }
  /** Clean buffer, disk changed: each open editor applies the diff itself. */
  | { type: 'reloaded'; path: WsPath; oldContent: string; newContent: string }
  | { type: 'conflict'; path: WsPath; disk: FileStat | null }
  | { type: 'closed'; path: WsPath };

export type ConflictChoice = 'acceptDisk' | 'keepMine';

/** Edits an editor holds that have not reached `edit` yet (`addFlusher`). */
export interface PendingEdits {
  /** True while edits are held. An external change then flushes them and becomes a conflict instead of a reload. */
  pending(): boolean;
  /** Some editors keep a proposed conversion on screen after backing it up in History. */
  hasUnstoredEdits?(): boolean;
  /** Pushes held edits into the buffer now. */
  flush(): Promise<void>;
}

export interface BufferStore {
  /** Aborted when the workspace session retires. */
  readonly lifetime: AbortSignal;
  open(path: WsPath): Promise<FileBuffer>;
  /**
   * Keeps the buffer open (opening it if needed) until every hold is released.
   * The last `release` saves pending edits. Failed saves and unresolved
   * conflicts stay in memory so reopening the file recovers the draft.
   */
  hold(path: WsPath): Promise<FileBuffer>;
  release(path: WsPath): Promise<void>;
  get(path: WsPath): FileBuffer | undefined;
  edit(path: WsPath, text: string, origin: EditOrigin): void;
  /** Saves a single file buffer immediately, running its pending flushers first (Manual Save `Mod+S` or Auto-Save). */
  save(path: WsPath): Promise<void>;
  /** Discards unsaved in-memory edits back to `diskText` after recording `local-unsaved` to History. */
  revert(path: WsPath): Promise<void>;
  /** True when edits schedule debounced autosaves (`true` by default); `false` in Manual Save mode. */
  isAutoSave(): boolean;
  /** Switches between Auto-Save and Manual Save at run time. Enabling Auto-Save schedules any dirty buffers. */
  setAutoSave(enabled: boolean): void;
  /** Flushes every pending autosave, running each flusher first; resolves when all writes settle. */
  flushAll(): Promise<void>;
  /**
   * An editor that holds edits not yet passed to `edit` (the rich editor's
   * serialize debounce, Phase 4 decision 4) registers how to push them now.
   * `flushAll` and `close` run every flusher for the path before saving; an
   * external change to a clean buffer with pending edits flushes them and
   * conflicts, so a reload never discards typing.
   */
  addFlusher(path: WsPath, flusher: PendingEdits): Unsubscribe;
  resolveConflict(path: WsPath, choice: ConflictChoice): Promise<void>;
  close(path: WsPath): Promise<void>;
  subscribe(path: WsPath | '*', listener: (event: BufferEvent) => void): Unsubscribe;
  /** Paths whose buffer holds text not on disk (dirty, saving, or in conflict): an in-app move leaves their links alone; a Live Web page sends them on mount. */
  unsavedPaths(): WsPath[];
  /** True when the path's buffer holds edits not on disk (dirty, saving, conflict, or pending flusher). Case-folded on Windows/macOS. */
  hasUnsaved(path: WsPath): boolean;
}
