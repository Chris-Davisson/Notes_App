import type { ReactNode } from 'react';
import type { FileStat, Unsubscribe, WsPath } from './paths';
import type { BufferStore, ConflictChoice } from './buffer-store';
import type { HistoryEntry } from './history';
import type { RichTextEditorProps } from './rich-editor';

/** Block: code-view (renderer). Monaco bound to one buffer. */
export interface CodeViewProps {
  path: WsPath;
  buffers: BufferStore;
}

/**
 * Block: web-view (renderer). Live Web: one sandboxed frame per mount over a
 * `workspace-web://` token (Phase 5); the page reloads when its files change
 * while it is visible, and pushes unsaved buffer text in its folder to main.
 */
export interface LiveWebViewProps {
  path: WsPath;
  buffers: BufferStore;
  /** Focus the page once it has loaded. */
  autoFocus: boolean;
  /** Compact embedded mode (Canvas / Page card): hides the permissions bar. */
  card?: boolean;
  /** Opens a workspace file when a granted dashboard calls `window.notes.openFile(path)`. */
  onOpenFile?(path: WsPath): void;
  /** The page loaded once, or could not be shown. */
  onReady(): void;
}

/** Block: conflict-bar (renderer). Accept Disk / Keep Mine, fatigue collapse (VISION Clarification 4). */
export interface ConflictBarProps {
  path: WsPath;
  disk: FileStat | null;
  /** True while conflicts recur inside `conflictFatigueWindowMs`: render the header indicator only. */
  collapsed: boolean;
  onResolve(choice: ConflictChoice): void;
  /** The collapsed indicator was clicked: show the full bar now. */
  onExpand?(): void;
}

/**
 * Block: conflict-bar (renderer). A rich-editor save that can only be written
 * as whole-file re-serialization, held until the user chooses (VISION
 * Clarification 1, Phase 4 decision 5).
 */
export interface NormalizationBarProps {
  /** md-bridge's reason for the fallback. */
  reason: string;
  /** The buffer's text now, and what the save would write. */
  before: string;
  after: string;
  onSave(): void;
  onKeepEditing(): void;
}

/** Block: history-view (renderer). Version list, diff against current, Restore, Deleted Files. */
export interface HistoryViewProps {
  path: WsPath;
  reviewDraft?: boolean;
  onRestore(entry: HistoryEntry): void;
}

/**
 * Block: app-shell (renderer). Composition root: the tree plus pane-layout.
 * A pane's tab content is `TabContent` in `pane-layout.ts`.
 */

/** What a board knows about the workspace's files: existence, kind and mtime, live. */
export interface WhiteboardFiles {
  importImages?(data: DataTransfer, dir: WsPath): Promise<WsPath[]>;
  stat(path: WsPath): FileStat | undefined;
  /** Fires on any file change; read `stat` again. */
  subscribe(listener: () => void): Unsubscribe;
  /** Every file path, for Locate suggestions. */
  files(): WsPath[];
}

/**
 * Block: whiteboard-view (renderer). The infinite canvas ported from
 * StrataCanvas (VISION §2), rendering a canvas-document over `path`'s buffer.
 */
export interface WhiteboardViewProps {
  path: WsPath;
  buffers: BufferStore;
  workspaceId: string;
  files: WhiteboardFiles;
  /** Tab key for header undo/redo registration. */
  viewKey?: string;
  /** Keyboard focus goes to the board on mount. */
  autoFocus: boolean;
  /** Opens a file in the active pane (a file card's Open). */
  onOpen(path: WsPath): void;
  /** Creates a text file for Extract to Note File; false when it could not (it exists, no access). */
  createNote(path: WsPath, text: string): Promise<boolean>;
  /** Renames this file in place (inline title edit in Notebook Page view). */
  onRename?(newName: string): Promise<boolean>;
  /** A context bundle of the selected cards (Phase 6 decision 8); app-shell shows it for copying. */
  onBundle(nodeIds: string[]): void;
  /** The editor an entered file card mounts: Markdown for notes and `.txt` (`enterCardRich`, Phase 8 decision 5), Monaco for code (`enterCardMonaco`); app-shell supplies it. */
  renderCardEditor(path: WsPath): ReactNode;
  /** The rich editor an entered text card mounts (Phase 4 decision 12). */
  renderTextEditor(props: RichTextEditorProps): ReactNode;
  /** A note card shown as a wiki article from its saved text; view-renderers supplies it. Without it, note cards offer no Article view. */
  renderArticle?(path: WsPath, text: string): ReactNode;
  /** A live HTML card's page: web-view's Live Web frame at the card's size (Phase 5 decision 30); view-renderers supplies it. */
  renderPage(path: WsPath): ReactNode;
  /**
   * A code card's text coloured as `path`'s language in Code view's theme: one HTML string per line, only
   * `<span class="mtkN">` around escaped text (Phase 5 decision 32). view-renderers supplies it from code-view's Monaco.
   */
  colorizeCode(path: WsPath, text: string): Promise<string[]>;
  /** The board painted for the first time. */
  onReady(): void;
}
