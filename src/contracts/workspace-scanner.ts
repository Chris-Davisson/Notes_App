import type { EntryKind, FileStat, Unsubscribe, WsPath } from './paths';

/**
 * Block: workspace-scanner (main). One startup pass over the workspace
 * (VISION Clarification 4). Consumers register before `start`; nothing else
 * reads the whole folder.
 */
export interface ScannedEntry {
  path: WsPath;
  kind: EntryKind;
  size: number;
  mtimeMs: number;
  /** Decoded text for text files within `textSizeLimitBytes`; null otherwise. */
  text: string | null;
  /** sha256 of the file bytes, hex. Null for folders and unread files. */
  hash: string | null;
}

export interface ScanSummary {
  entries: number;
  textFiles: number;
  bytesRead: number;
  durationMs: number;
}

/** Main-process consumer API. Consumers are history (1b), reference-index (2), text-index (6). */
export interface ScanConsumer {
  readonly name: string;
  onEntry(entry: ScannedEntry): void | Promise<void>;
  onComplete(summary: ScanSummary): void | Promise<void>;
}

export interface WorkspaceScanner {
  register(consumer: ScanConsumer): Unsubscribe;
  /** Scans the open workspace. Resolves when every consumer has finished. */
  start(): Promise<ScanSummary>;
}

export interface ScanProgress {
  scanned: number;
  done: boolean;
}

export interface ScannerInvoke {
  /** Every file and folder from the last scan, merged with watcher changes since. */
  'scanner:getEntries': { args: []; result: FileStat[] };
}

export interface ScannerEvents {
  'scanner:progress': [progress: ScanProgress];
}
