import type { WsPath } from './paths';

/** Block: history (main). VISION Clarification 6 in full. */
export type HistorySource = 'app' | 'external' | 'restore' | 'delete' | 'initial' | 'local-unsaved';

export interface HistoryEntry {
  time: number;
  /** sha256 of the content, hex; the blob name. */
  hash: string;
  source: HistorySource;
  size: number;
}

export interface DeletedFile {
  path: WsPath;
  deletedAt: number;
  lastHash: string;
  size: number;
}

export interface HistoryInvoke {
  'history:list': { args: [path: WsPath]; result: HistoryEntry[] };
  'history:readBlob': { args: [hash: string]; result: string | null };
  'history:listDeleted': { args: []; result: DeletedFile[] };
  /** Renderer hands over an unsaved buffer the moment a conflict is detected. */
  'history:recordLocalUnsaved': { args: [path: WsPath, text: string, sessionId: string]; result: HistoryEntry };
}

export interface HistoryEvents {
  'history:changed': [path: WsPath];
}
