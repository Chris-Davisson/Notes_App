import { createContext, useContext, type ReactNode } from 'react';
import type { WhiteboardFiles } from '../../contracts/views';
import type { WsPath } from '../../contracts/paths';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { WebMount } from '../../contracts/web-sandbox';

/** Board-wide services cards need. The value is stable for a board's lifetime, so it never re-renders a card. */
export interface BoardServices {
  workspaceId: string;
  files: WhiteboardFiles;
  previews: PreviewCache;
  onOpen(path: WsPath): void;
  onLocate(nodeId: string): void;
  /** Fit to PDF: the card keeps its width and its height shows every page. */
  onFit(nodeId: string): void;
  /** The board's own path: text cards' links and images resolve from its folder. */
  boardPath: WsPath;
  /** The editor an entered file card mounts: rich for notes (`enterCardRich`), Monaco for code (`enterCardMonaco`). */
  renderCardEditor(path: WsPath): ReactNode;
  /** The rich editor an entered text card mounts (Phase 4 decision 12). */
  renderTextEditor(props: RichTextEditorProps): ReactNode;
  /** A live HTML card's page (Phase 5 decision 30). */
  renderPage(path: WsPath): ReactNode;
  /** Mounts self-contained inline HTML/CSS/JS inside an offline sandbox frame (`web:mountInline`). */
  mountInlineWeb(html: string): Promise<WebMount>;
  /** Revokes an inline HTML sandbox token (`web:unmount`). */
  unmountInlineWeb(token: string): Promise<void>;
  /** A code card's lines coloured by Monaco (Phase 5 decision 32). */
  colorizeCode(path: WsPath, text: string): Promise<string[]>;
}

export type Preview = { ok: true; text: string; truncated: boolean } | { ok: false; reason: string };

/** File previews by path and mtime, for this board only: re-mounting a culled card does not read again. */
export interface PreviewCache {
  get(path: WsPath, mtimeMs: number): Preview | undefined;
  load(path: WsPath, mtimeMs: number): Promise<Preview>;
}

export function createPreviewCache(read: (path: WsPath) => Promise<Preview>): PreviewCache {
  const done = new Map<string, Preview>();
  const pending = new Map<string, Promise<Preview>>();
  const key = (path: WsPath, mtimeMs: number) => `${mtimeMs}:${path}`;
  return {
    get: (path, mtimeMs) => done.get(key(path, mtimeMs)),
    load(path, mtimeMs) {
      const k = key(path, mtimeMs);
      const hit = done.get(k);
      if (hit) return Promise.resolve(hit);
      let p = pending.get(k);
      if (!p) {
        p = read(path).then((preview) => {
          done.set(k, preview);
          pending.delete(k);
          return preview;
        });
        pending.set(k, p);
      }
      return p;
    },
  };
}

export const BoardContext = createContext<BoardServices | null>(null);

export function useBoard(): BoardServices {
  const board = useContext(BoardContext);
  if (!board) throw new Error('A card rendered outside a board');
  return board;
}
