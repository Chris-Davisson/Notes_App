/**
 * Canonical workspace path (VISION Clarification 4, "Canonical paths").
 *
 * Workspace-relative, POSIX separators, NFC-normalized, original case preserved,
 * no leading or trailing slash. The workspace root itself is the empty string.
 * Produce one only through `toWsPath` in `src/shared/workspace-path`.
 * Absolute paths and backslashes never cross a contract.
 */
export type WsPath = string & { readonly __brand: 'WsPath' };

/** Map key for a WsPath: case-folded on case-insensitive file systems. */
export type WsPathKey = string & { readonly __brand: 'WsPathKey' };

export type EntryKind = 'file' | 'dir';

export interface FileStat {
  path: WsPath;
  kind: EntryKind;
  size: number;
  mtimeMs: number;
}

export type LineEnding = 'lf' | 'crlf' | 'mixed' | 'none';

/** Decoded text of a file. `text` never contains the BOM; `bom` records it. */
export interface TextFileContent {
  path: WsPath;
  text: string;
  bom: boolean;
  eol: LineEnding;
  size: number;
  mtimeMs: number;
  /** Set when the file is over `config/behavior.json#textSizeLimitBytes`: it opens read-only. */
  readOnly?: 'tooLarge';
}

export type Unsubscribe = () => void;
