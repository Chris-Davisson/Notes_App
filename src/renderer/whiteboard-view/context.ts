import { createContext, useContext, type ReactNode } from 'react';
import type { WhiteboardFiles } from '../../contracts/views';
import type { WsPath } from '../../contracts/paths';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { WebMount } from '../../contracts/web-sandbox';
import { behavior } from '../../shared/config';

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
  /** A note card as a wiki article (article-view through view-renderers); absent when the host offers none. */
  renderArticle?(path: WsPath, text: string): ReactNode;
  /** Shows a note card as an article or as Markdown, saved on the card as `x-view`. Ignored on read-only boards. */
  onCardView(nodeId: string, view: CardView): void;
  /** A live HTML card's page (Phase 5 decision 30). */
  renderPage(path: WsPath): ReactNode;
  /** Mounts self-contained inline HTML/CSS/JS inside an offline sandbox frame (`web:mountInline`). */
  mountInlineWeb(html: string): Promise<WebMount>;
  /** Revokes an inline HTML sandbox token (`web:unmount`). */
  unmountInlineWeb(token: string): Promise<void>;
  /** A code card's lines coloured by Monaco (Phase 5 decision 32). */
  colorizeCode(path: WsPath, text: string): Promise<string[]>;
}

/** How a note card shows its note: `article` (wiki page) or `markdown`. Unset: an article when the note has `layout: article`. */
export type CardView = 'article' | 'markdown';

export type Preview = { ok: true; text: string; truncated: boolean } | { ok: false; reason: string };

/** File previews by path and mtime, for this board only: re-mounting a culled card does not read again. */
export interface PreviewCache {
  get(path: WsPath, mtimeMs: number): Preview | undefined;
  load(path: WsPath, mtimeMs: number): Promise<Preview>;
}

export function createPreviewCache(read: (path: WsPath) => Promise<Preview>, capacity = behavior('detailCardBudget')): PreviewCache {
  // Keep at most one version of a file. Old reads can finish after a newer
  // edit, so publish only if the entry is still the current request.
  const entries = new Map<WsPath, { mtimeMs: number; request: Promise<Preview>; value?: Preview }>();
  return {
    get(path, mtimeMs) {
      const entry = entries.get(path);
      if (!entry || entry.mtimeMs !== mtimeMs) return;
      entries.delete(path);
      entries.set(path, entry);
      return entry.value;
    },
    load(path, mtimeMs) {
      const hit = entries.get(path);
      if (hit?.mtimeMs === mtimeMs) return hit.request;
      const request = read(path).catch((): Preview => ({ ok: false, reason: 'Read failed' }));
      const entry = { mtimeMs, request };
      entries.delete(path);
      entries.set(path, entry);
      if (entries.size > capacity) entries.delete(entries.keys().next().value!);
      void request.then((preview) => {
        const current = entries.get(path);
        if (current !== entry) return;
        if (preview.ok) current.value = preview;
        else entries.delete(path);
      });
      return request;
    },
  };
}

export const BoardContext = createContext<BoardServices | null>(null);

export function useBoard(): BoardServices {
  const board = useContext(BoardContext);
  if (!board) throw new Error('A card rendered outside a board');
  return board;
}
