import type { ReactNode } from 'react';
import type { BufferStore } from './buffer-store';
import type { Command } from './command-palette';
import type { BundleScope } from './context-bundler';
import type { LlmTaskInvocation } from './llm';
import type { WsPath } from './paths';
import type { RichTextEditorProps } from './rich-editor';
import type { WhiteboardFiles } from './views';

/**
 * Block: view-renderers (renderer). Any pane renders `(filePath, viewMode)`
 * (`docs/VISION.md` Clarification 3).
 *
 * - `markdown`: Markdown (`.md`/`.markdown`/`.mdx` default; switchable on `.docx`, `.rtf`, `.kanban`), live preview over raw text.
 * - `rich`: Rich Note (`.docx`, `.rtf` via `rich-docs`), ProseMirror over `md-bridge`.
 * - `web`: Live Web (`.html`, `.htm`), offline sandboxed `workspace-web://` frame.
 * - `code`: Plain Text / Code, Monaco on the file's buffer (sole view for `.txt` and code; `Text` on `.md`, `Code` elsewhere).
 * - `media`: Data/Media studios: images/SVG, video, audio, PDF (Chromium's viewer), CSV/JSON/Jupyter/diagram/3D/archive/Office/SQLite/font/WASM/hex.
 * - `board`: Whiteboard (`.canvas`), infinite spatial canvas over JSON Canvas 1.0.
 * - `page`: Notebook Page (`.page`), OneNote-style paper sheet over JSON Canvas 1.0.
 * - `kanban`: Kanban Board (`.kanban`, or Obsidian-format `.md` with `kanban-plugin:` frontmatter).
 * - a `Look`: the file as HTML in one of the templates (`note-view`). With automatic defaults, Markdown frontmatter can select `layout: article` or `layout: docs`.
 */
export type ViewMode = 'markdown' | 'rich' | 'web' | 'code' | 'media' | 'board' | 'page' | 'kanban' | Look;

/** The templates in `note-view/templates`, with the name each shows. The keys are saved with tabs and default views. */
export const LOOKS = { reader: 'Reader', article: 'Wiki', docs: 'Docs', print: 'Print' } as const;
export type Look = keyof typeof LOOKS;
export const isLook = (view: string | undefined): view is Look => view !== undefined && Object.hasOwn(LOOKS, view);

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
  /** Renames a file in place (inline Notebook Page title editing); false when cancelled or invalid. */
  renameFile?(path: WsPath, newName: string): Promise<boolean>;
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
  /** Runs a configured local LLM task against a file or article part. */
  runLlmTask?(invocation: LlmTaskInvocation): void;
  /** Opens Settings directly to the AI tab for configuring Ollama / tasks. */
  openLlmSettings?(): void;
}

export interface ViewRendererProps {
  path: WsPath;
  view: ViewMode;
  services: ViewServices;
  /** Identifies the tab, so a view can keep per-tab state (cursor, scroll) across tab switches. */
  viewKey: string;
  /** Take keyboard focus on mount (the user opened it in the active pane). */
  autoFocus: boolean;
  /** Opened by the user during this session (not restored at startup), so media autoplay preferences apply even when tree keeps focus. */
  userOpened?: boolean;
  /** Switches this tab to another view mode (a stand-in's "Show code"). */
  onSwitchView(view: ViewMode): void;
  /** The view has painted once. */
  onReady(): void;
}
