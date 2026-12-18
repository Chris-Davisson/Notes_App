import { BrowserWindow, shell } from 'electron';
import * as path from 'node:path';
import type { FormatAction } from '../contracts/app';
import type { LlmTask } from '../contracts/llm';
import { installContextMenu } from './context-menu';
import { externalUrl } from './external';
import { DEFAULT_WINDOW, type WindowPlacement } from './window-state';

const DEV_SERVER_URL = 'http://localhost:5173';


/** The one app window, hardened as in StrataCanvas (VISION §2, §5 process rule 1). */
export function createMainWindow(options: {
  isDev: boolean;
  backgroundColor: string;
  onFormatAction?: (action: FormatAction) => void;
  getLlmTasks?: () => readonly LlmTask[];
  onLlmTask?: (taskId: string) => void;
  /** Where to open (`placeWindow`); the default size, centred, without it. */
  placement?: WindowPlacement;
}): BrowserWindow {
  const { maximized, ...bounds } = options.placement ?? DEFAULT_WINDOW;
  const win = new BrowserWindow({
    ...bounds,
    // Leave minimum sizing to the OS so snapping also works on scaled displays.
    show: false,
    backgroundColor: options.backgroundColor,
    title: 'Notes App',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
    },
  });

  const contents = win.webContents;
  installContextMenu(contents, (action) => options.onFormatAction?.(action), options.getLlmTasks, options.onLlmTask);
  // A single page: nothing navigates the app window or opens a child window.
  // http(s) and mailto links open in the user's browser or mail client (`externalUrl`).
  contents.setWindowOpenHandler(({ url }) => {
    const external = externalUrl(url);
    if (external) void shell.openExternal(external);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (options.isDev && url.startsWith(DEV_SERVER_URL)) return;
    event.preventDefault();
    const external = externalUrl(url);
    if (external) void shell.openExternal(external);
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  win.once('ready-to-show', () => {
    if (maximized) win.maximize();
    win.show();
  });

  if (options.isDev) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  return win;
}
