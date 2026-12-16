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
  /** When the file was created (or copied in), where the file system records it; absent or 0 otherwise. */
  birthtimeMs?: number;
}

export type LineEnding = 'lf' | 'crlf' | 'mixed' | 'none';

/** Decoded text of a file. `text` never contains the BOM; `bom` records it. */
export interface TextFileContent {
  /** Digest of the actual file bytes, including any BOM or native container. */
  contentHash?: string;
  path: WsPath;
  text: string;
  bom: boolean;
  eol: LineEnding;
  size: number;
  mtimeMs: number;
  /** A large file or a native document awaiting a verified backup. */
  readOnly?: 'tooLarge' | 'original';
}

export type Unsubscribe = () => void;
