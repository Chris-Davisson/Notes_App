/** App bootstrap channels. Not a block: the process glue every block runs inside. */
export interface AppInfo {
  name: string;
  version: string;
  platform: 'win32' | 'darwin' | 'linux';
  /** True on Windows and default macOS volumes: WsPath keys are case-folded. */
  caseInsensitivePaths: boolean;
}

/** Workspace app-state key: rewrite links on in-app moves without asking (Phase 2 decision 3; shown in Settings, Phase 3 decision 5). */
export const AUTO_UPDATE_LINKS_KEY = 'refs.autoUpdateLinks';

export interface AppInvoke {
  'app:getInfo': { args: []; result: AppInfo };
  /** Small per-workspace UI state (expanded folders, last open file). JSON values only. */
  'appState:get': { args: [workspaceId: string, key: string]; result: unknown };
  'appState:set': { args: [workspaceId: string, key: string, value: unknown]; result: void };
}

/**
 * Links that leave the app (Phase 4 decision 10): a renderer `window.open`
 * of one of these opens the system browser or mail client; main denies every
 * other window and navigation.
 */
export const EXTERNAL_SCHEMES: readonly string[] = ['http:', 'https:', 'mailto:'];

export interface AppEvents {
  /** Main asks the renderer to flush pending autosaves before the window closes. */
  'app:flushBeforeClose': [];
}

export interface AppSends {
  'app:flushComplete': [];
  /**
   * The workspace's tree and restored pane have painted. Main holds the
   * open-time background pass (scanner contents, history index) until then,
   * so it never competes with `coldStart`.
   */
  'app:workspaceShown': [workspaceId: string];
}
