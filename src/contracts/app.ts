import type { WsPath } from './paths';
import type { MutationResult } from './write-path';

/** App bootstrap channels. Not a block: the process glue every block runs inside. */
export interface AppInfo {
  name: string;
  version: string;
  platform: 'win32' | 'darwin' | 'linux';
  /** True on Windows and default macOS volumes: WsPath keys are case-folded. */
  caseInsensitivePaths: boolean;
  /** True when Notes App's own source workspace is available for live self-editing. */
  selfSourceAvailable?: boolean;
}

export interface SelfStatus {
  available: boolean;
  isSelfWorkspace: boolean;
  rootLabel: string;
  blockCount: number;
  contractCount: number;
  themeCount: number;
  nodeVersion: string;
  electronVersion: string;
}

export interface SelfBuildResult {
  ok: boolean;
  durationMs: number;
  log: string;
}

/** Workspace app-state key: rewrite links on in-app moves without asking (Phase 2 decision 3; shown in Settings, Phase 3 decision 5). */
export const AUTO_UPDATE_LINKS_KEY = 'refs.autoUpdateLinks';

export interface ReleaseDownload {
  label: string;
  url: string;
}

export interface AppInvoke {
  'app:checkUpdate': { args: []; result: { installed: string | null; published: string | null; downloads: ReleaseDownload[] } };
  'app:getInfo': { args: []; result: AppInfo };
  /** Small per-workspace UI state (expanded folders, last open file). JSON values only. */
  'appState:get': { args: [workspaceId: string, key: string]; result: unknown };
  'appState:set': { args: [workspaceId: string, key: string, value: unknown]; result: void };
  /** Introspects Notes App's own live runtime and self-source availability. */
  'app:selfStatus': { args: []; result: SelfStatus };
  /** Synthesizes an interactive `.canvas` architecture board of the workspace's blocks and contracts. */
  'app:generateSelfCanvas': { args: [targetPath: WsPath]; result: MutationResult };
  /** Verifies (`check`) or compiles (`build`) Notes App's own source tree from main. */
  'app:selfBuild': { args: [mode: 'check' | 'build']; result: SelfBuildResult };
  /** Flushes open buffers and reloads the app window so self-edits take effect live. */
  'app:reloadRenderer': { args: []; result: void };
}

/**
 * Links that leave the app (Phase 4 decision 10): a renderer `window.open`
 * of one of these opens the system browser or mail client; main denies every
 * other window and navigation.
 */
export const EXTERNAL_SCHEMES: readonly string[] = ['http:', 'https:', 'mailto:'];

export type FormatAction =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'paragraph'
  | 'bullet'
  | 'ordered'
  | 'check'
  | 'quote';

export type EditAction = 'undo' | 'redo';

export interface AppEvents {
  /** Freeze input until main completes or cancels this specific transition. */
  'app:flushBeforeClose': [requestId: number, reason: LeaveReason];
  'app:resume': [requestId: number];
  /** Native text context menu formatting command dispatched to the currently focused editor. */
  'app:formatAction': [action: FormatAction];
  /** Native macOS Edit menu Undo/Redo routed to the focused tree, editor, or input. */
  'app:editAction': [action: EditAction];
  /** Native text context menu AI task dispatched to the currently focused editor. */
  'app:llmTask': [taskId: string];
}

export interface AppSends {
  'app:flushComplete': [requestId: number, safe: boolean];
  /**
   * The workspace's tree and restored pane have painted. Main holds the
   * open-time background pass (scanner contents, history index) until then,
   * so it never competes with `coldStart`.
   */
  'app:workspaceShown': [workspaceId: string];
  /** Delegate Edit menu Undo/Redo back to Chromium for native inputs and contenteditable card editors. */
  'app:nativeEdit': [action: EditAction];
}

export type LeaveReason = 'switch' | 'reattach' | 'reload' | 'close' | 'quit';
