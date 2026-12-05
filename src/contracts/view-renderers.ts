import type { ReactNode } from 'react';
import type { BufferStore } from './buffer-store';
import type { Command } from './command-palette';
import type { BundleScope } from './context-bundler';
import type { WsPath } from './paths';
import type { RichTextEditorProps } from './rich-editor';
import type { WhiteboardFiles } from './views';

/**
 * Block: view-renderers (renderer). Any pane renders `(filePath, viewMode)`
 * (VISION Clarification 3).
 *
 * - `markdown`: Markdown (`.md`, `.txt`), the file's own text with a live preview (Phase 8).
 * - `rich`: Rich Note (`.md`), the rich editor (Phase 4); switchable, no longer a default (Phase 8 decision 6).
 * - `web`: Live Web (`.html`), the page in a sandboxed `workspace-web://` frame (Phase 5).
 * - `code`: Code/Raw, Monaco on the file's buffer.
 * - `media`: Data/Media: images and SVG, video, audio, CSV as a table; PDF in Chromium's viewer (Phase 5 decision 17).
 * - `board`: Whiteboard (`.canvas`).
 */
export type ViewMode = 'markdown' | 'rich' | 'web' | 'code' | 'media' | 'board';

/** The view a path opens in, and the views it can switch to (the default first). */
export interface ViewRule {
  default: ViewMode;
  allowed: readonly ViewMode[];
}

/** What every renderer may use; one object for the whole app, stable for a workspace. */
export interface ViewServices {
  buffers: BufferStore;
  workspaceId: string;
  files: WhiteboardFiles;
  /** Opens a file in the active pane, in its default view or the one given. */
  open(path: WsPath, view?: ViewMode): void;
  /** Creates a text file (Extract to Note File); false when it could not. */
  createNote(path: WsPath, text: string): Promise<boolean>;
  /** The editor a board's entered file card mounts: Markdown for notes and `.txt` (`enterCardRich`, Phase 8 decision 5), Monaco otherwise (`enterCardMonaco`). */
  renderCardEditor(path: WsPath): ReactNode;
  /** The rich editor for a board's entered text card (Phase 4 decision 12). `boardPath` resolves its links and images. */
  renderTextEditor(props: RichTextEditorProps): ReactNode;
  /** Adds commands to the app's palette (the rich editor's table and checklist commands); returns the remover. */
  registerCommands(commands: readonly Command[]): () => void;
  /** Builds a context bundle and shows it for copying (Phase 6 decisions 8–11). */
  bundle(scope: BundleScope): void;
  /** Records text that will not be written (a held whole-file save being flushed) as `local-unsaved` in History. */
  recordUnsaved(path: WsPath, text: string): Promise<void>;
}

export interface ViewRendererProps {
  path: WsPath;
  view: ViewMode;
  services: ViewServices;
  /** Identifies the tab, so a view can keep per-tab state (cursor, scroll) across tab switches. */
  viewKey: string;
  /** Take keyboard focus on mount (the user opened it in the active pane). */
  autoFocus: boolean;
  /** Switches this tab to another view mode (a stand-in's "Show code"). */
  onSwitchView(view: ViewMode): void;
  /** The view has painted once. */
  onReady(): void;
}
