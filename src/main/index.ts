import { app, BrowserWindow, dialog, Menu, protocol, screen, session } from 'electron';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import type { AppInfo, LeaveReason } from '../contracts/app';
import { MEDIA_SCHEME } from '../contracts/media-protocol';
import type { WsPath } from '../contracts/paths';
import type { FileChange } from '../contracts/watcher';
import { WEB_SCHEME } from '../contracts/web-sandbox';
import { behavior, getConfig } from '../shared/config';
import { createKeymapMatcher } from '../shared/keymap';
import { isYoutubeOrigin, YOUTUBE_EMBED_ORIGIN } from '../shared/youtube';
import { Access } from './access';
import { registerNearby } from './sync/nearby-ipc';
import { ScratchStore } from './scratch';
import { AppState } from './app-state';
import { registerPrivilegedSchemes } from './schemes';
import { emit, handle, onSend, setIpcWindow } from './ipc';
import { createMediaHandler, isWorkspacePdfUrl } from './media-protocol';
import { currentPdfPage, goToPdfPage } from './media-protocol/pdf-place';
import { findSelfSourceRoot, inspectSelfStatus, runSelfBuild } from './self-host';
import { LlmService } from './llm';
import { SettingsStore } from './settings';
import { chooseShell, createTerminalHost, ensureSpawnHelper, shellEnv, type SpawnPty, type TerminalHost } from './terminal-host';
import { workerChannel } from './text-index';
import { createWebSandbox, guardWebFrames, WebAppGrantStore, type WebSandbox } from './web-sandbox';
import { diagnosticsFile, logDiagnostic, setDiagnosticsFolder } from './diagnostics';
import { createMainWindow } from './window';
import { workerInspector } from './write-path/inspect';
import { placeWindow, trackWindowPlacement } from './window-state';
import { type DamagedFile, onDamaged, readJson } from './app-data';
import { createWorkspaceHost, registerAccessHandlers, type WorkspaceHost } from './workspace';

// Fails loudly on bad config before anything else runs.
const config = getConfig();

registerPrivilegedSchemes();

const isDev = process.env.NODE_ENV === 'development';
const isSmokeTest = process.argv.includes('--smoke-test');
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';

// One app process per profile, so two never contend over app data files
// (workspaces.json, settings.json, history/): a second launch focuses this
// window instead. The lock follows userData, so test profiles stay apart;
// the smoke test runs beside an open app.
const primaryInstance = isSmokeTest || app.requestSingleInstanceLock();
if (!primaryInstance) app.exit(0);
// Problems in the main process and its helpers go to app data logs/diagnostics.log.
setDiagnosticsFolder(join(app.getPath('userData'), 'logs'));
let toldAboutProblem = false;
const mainProblem = (kind: string, error: unknown) => {
  logDiagnostic(kind, error);
  // Once a session: the app keeps running, as Electron's own handler would, but says so.
  if (toldAboutProblem || !app.isReady() || isSmokeTest) return;
  toldAboutProblem = true;
  void dialog.showMessageBox({
    type: 'warning',
    message: 'Notes App hit an unexpected problem',
    detail: `It is still running. If something stops working, save your work and restart Notes App.\n\nDetails: ${diagnosticsFile() ?? 'the console'}`,
  });
};
// App data files that could not be read, shown once the window has loaded (several at once in one notice).
let damagedPending: DamagedFile[] = [];
let windowLoaded = false;
const showDamaged = () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!windowLoaded || !win || win.isDestroyed() || damagedPending.length === 0 || isSmokeTest) return;
  const list = damagedPending;
  damagedPending = [];
  const folders = [...new Set(list.map((entry) => dirname(entry.file)))];
  void dialog.showMessageBox(win, {
    type: 'warning',
    message: list.length === 1 ? `Notes App could not read ${basename(list[0]!.file)}` : 'Notes App could not read some of its data files',
    detail: [
      ...list.map((entry) => entry.backup
        ? `${basename(entry.file)}: the original file was kept as ${basename(entry.backup)}.`
        : `${basename(entry.file)}: could not be read or moved aside, so defaults are in use.`),
      '',
      folders.length === 1 ? `Folder: ${folders[0]}` : `Folders:\n${folders.join('\n')}`,
    ].join('\n'),
  });
};
onDamaged((entry) => {
  damagedPending.push(entry);
  showDamaged();
});
process.on('uncaughtException', (error) => mainProblem('uncaughtException', error));
process.on('unhandledRejection', (reason) => mainProblem('unhandledRejection', reason));
app.on('child-process-gone', (_event, details) => logDiagnostic('child-process-gone', details));

app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

/** `--bench-workspace <path>`: the bench runner opens this folder instead of the last workspace. */
function benchWorkspaceArg(): string | null {
  const i = process.argv.indexOf('--bench-workspace');
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

let nearby: ReturnType<typeof registerNearby> | undefined;
let llm: LlmService | null = null;
let workspaceHost: WorkspaceHost | null = null;
let webSandbox: WebSandbox | null = null;
let workspaceIdNow: () => string | null = () => null;
let workspaceRootNow: () => string | null = () => null;
let terminals: TerminalHost | null = null;
let selfSourceRoot: string | null = null;

/** node-pty loads with the first terminal, never on the start path (Phase 7 decision 7). */
let spawnPty: SpawnPty | null = null;
const loadPty = (): SpawnPty => {
  if (spawnPty) return spawnPty;
  const load = createRequire(__filename);
  if (process.platform === 'darwin') ensureSpawnHelper(dirname(load.resolve('node-pty/package.json')));
  return (spawnPty = (load('node-pty') as { spawn: SpawnPty }).spawn);
};

/** The app needs no camera, microphone, location, or notifications. Page frames get nothing (Phase 5 decision 8). */
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
const fromPage = (url: string | undefined) => url === 'null' || (url?.startsWith(`${WEB_SCHEME}:`) ?? false);
/** A YouTube card's frames get fullscreen and nothing else (Phase 5 decision 35). */
const permitted = (permission: string, url: string | undefined) =>
  ALLOWED_PERMISSIONS.has(permission) && !fromPage(url) && (!isYoutubeOrigin(url ?? '') || permission === 'fullscreen');
/**
 * YouTube refuses an embed whose request carries no Referer (error 153), and a
 * `file:` app sends none; the embed document gets the app's id as an https
 * origin, as YouTube asks of apps (Phase 5 decision 36).
 */
const YOUTUBE_REFERER = 'https://dev.davisson.notesapp/';
const pathsOf = (changes: FileChange[]): WsPath[] => changes.map((c) => (c.type === 'delete' ? c.path : c.stat.path));

declare const __BUILD_COMMIT__: string;

function registerAppHandlers(): SettingsStore {
  handle('app:checkUpdate', async () => {
    const { publishedBuild, releaseDownloads } = await import('./updates');
    const installed = __BUILD_COMMIT__ || null;
    const published = await publishedBuild();
    const downloads = published && installed !== published ? releaseDownloads(process.platform, process.arch) : [];
    return { installed, published, downloads };
  });
  // Self-editing is a developer tool: a packaged app never offers it (Welcome, palette, Settings).
  selfSourceRoot = app.isPackaged ? null : findSelfSourceRoot([app.getAppPath(), __dirname, process.cwd()]);
  handle('app:getInfo', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: (process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux') as AppInfo['platform'],
    caseInsensitivePaths: caseInsensitive,
    selfSourceAvailable: selfSourceRoot !== null,
  }));
  const appWindow = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  onSend('app:nativeEdit', (action) => {
    const win = appWindow();
    if (!win) return;
    if (action === 'undo') win.webContents.undo();
    else if (action === 'redo') win.webContents.redo();
  });
  handle('pdf:currentPage', (src) => currentPdfPage(appWindow(), String(src), workspaceIdNow()));
  handle('pdf:goToPage', (src, page) => goToPdfPage(appWindow(), String(src), workspaceIdNow(), Number(page)));
  handle('app:selfStatus', () => inspectSelfStatus(selfSourceRoot, workspaceRootNow(), caseInsensitive));
  handle('app:selfBuild', (mode) => runSelfBuild(selfSourceRoot, mode));
  handle('app:reloadRenderer', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (!win) return;
    await leaveWorkspace(win, 'reload', () => win.webContents.reload());
  });
  const userData = app.getPath('userData');
  const settings = new SettingsStore(join(userData, 'settings.json'), join(userData, 'themes'), [
    join(userData, 'workspaces.json'), join(userData, 'workspace-state'), join(userData, 'history'),
    join(userData, 'llm.json'), join(userData, 'nearby.json'), join(userData, 'web-apps.json'), join(userData, 'sync'),
  ]);
  handle('settings:get', () => settings.get());
  handle('settings:set', async (patch) => {
    const next = await settings.set(patch);
    if (patch.historyLimits && next.historyLimits) await workspaceHost?.setHistoryLimits(next.historyLimits);
    emit('settings:changed', next);
    return next;
  });
  handle('settings:listThemes', () => settings.listThemes());
  handle('settings:saveTheme', async (theme) => {
    const res = await settings.saveTheme(theme);
    if (res.ok) emit('settings:changed', await settings.get());
    return res;
  });
  handle('settings:deleteTheme', async (id) => {
    const res = await settings.deleteTheme(id);
    if (res.ok) emit('settings:changed', await settings.get());
    return res;
  });

  const llmService = new LlmService({
    configFile: join(userData, 'llm.json'),
    timeoutMs: () => behavior('llmTimeoutMs'),
    onChanged: (cfg) => emit('llm:changed', cfg),
  });
  llm = llmService;
  void llmService.getConfig().catch(() => {});
  handle('llm:getConfig', () => llmService.getConfig());
  handle('llm:saveConfig', (patch) => llmService.saveConfig(patch));
  handle('llm:listModels', (probe) => llmService.listModels(probe));
  handle('llm:runTask', (request) => llmService.runTask(request));
  handle('llm:cancel', (requestId) => llmService.cancel(requestId));
  return settings;
}

/**
 * The app's hotkeys belong to the renderer (command-palette), so the default
 * menu's accelerators (Ctrl+W closing the window, Ctrl+R reloading) go. macOS
 * keeps its app and Edit menus, which copy and paste need there, while routing
 * Undo and Redo through the renderer so non-editable surfaces like the file
 * tree receive Cmd+Z / Cmd+Shift+Z instead of being swallowed natively.
 */
function setMenu(): void {
  const editMenu: Electron.MenuItemConstructorOptions = {
    label: 'Edit',
    submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => emit('app:editAction', 'undo') },
      { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => emit('app:editAction', 'redo') },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'pasteAndMatchStyle' },
      { role: 'delete' },
      { type: 'separator' },
      { role: 'selectAll' },
    ],
  };
  const template: Electron.MenuItemConstructorOptions[] = process.platform === 'darwin' ? [{ role: 'appMenu' }, editMenu] : [];
  if (isDev) template.push({
    label: 'Develop',
    submenu: [
      { role: 'toggleDevTools' },
      {
        label: 'Reload', accelerator: 'CmdOrCtrl+R',
        click: () => {
          const win = BrowserWindow.getFocusedWindow();
          if (win) void leaveWorkspace(win, 'reload', () => win.webContents.reload());
        },
      },
    ],
  });
  Menu.setApplicationMenu(template.length ? Menu.buildFromTemplate(template) : null);
}

async function registerWorkspace(settings: SettingsStore): Promise<void> {
  const userData = app.getPath('userData');
  const access = await Access.create({ registryFile: join(userData, 'workspaces.json'), caseInsensitive });
  nearby = registerNearby(access, userData);
  const scratch = new ScratchStore(join(userData, 'scratch.json'));
  const scope = (session: string) => {
    if (!access.workspace || session !== access.workspace.sessionId) throw new Error('Workspace session ended');
    return access.workspace.id;
  };
  const sweep = () => void scratch.cleanup().catch(() => logDiagnostic('scratch-cleanup-failed', {}));
  sweep();
  const cleanupInterval = 60 * 60 * 1000;
  setInterval(sweep, cleanupInterval).unref();

  handle('scratch:open', (session, target) => scratch.open(scope(session), target));
  handle('scratch:leave', (session, lease) => scratch.leave(scope(session), lease));
  handle('scratch:save', (session, page, revision) => scratch.save(scope(session), page, revision));
  workspaceIdNow = () => access.workspace?.id ?? null;
  workspaceRootNow = () => access.root;
  protocol.handle(MEDIA_SCHEME, createMediaHandler({ workspaceId: () => access.workspace?.id ?? null, resolve: (path) => access.resolve(path) }));
  const webApps = new WebAppGrantStore(join(userData, 'web-apps.json'), caseInsensitive);
  const sandbox = createWebSandbox({
    workspaceId: () => access.workspace?.id ?? null,
    resolve: (path) => access.resolve(path),
    caseInsensitive,
    textSizeLimitBytes: behavior('textSizeLimitBytes'),
    reloadDebounceMs: behavior('webReloadDebounceMs'),
    onChanged: (tokens) => emit('web:changed', tokens),
    apps: webApps,
    entries: () => workspaceHost?.entries() ?? [],
    writePath: () => workspaceHost?.writePath ?? null,
    fetchTimeoutMs: () => behavior('syncTimeoutMs'),
    onPermissionsChanged: (path, state) => emit('web:permissionsChanged', path, state),
    onWorkspaceFilesChanged: (updates) => emit('web:workspaceFilesChanged', updates),
    onFileWritten: (path, created) => emit('web:fileWritten', path, created),
  });
  webSandbox = sandbox;
  protocol.handle(WEB_SCHEME, (request) => sandbox.handle(request));
  handle('web:mount', (path) => sandbox.mount(path));
  handle('web:mountInline', (html) => sandbox.mountInline(html));
  handle('web:unmount', (token) => sandbox.unmount(token));
  handle('web:getPermissions', (path) => sandbox.getPermissions(path));
  handle('web:setPermissions', (path, permissions) => sandbox.setPermissions(path, permissions));
  handle('web:reapprove', (path) => sandbox.reapprove(path));
  handle('web:revokePermissions', (path) => sandbox.revokePermissions(path));
  handle('web:bridge', (token, request) => sandbox.bridge(token, request));
  onSend('web:overlay', (path, text) => sandbox.setOverlay(path, text));
  const shells = createTerminalHost({
    spawn: (file, args, options) => loadPty()(file, args, options),
    shell: () => chooseShell(process.platform, process.env, behavior('terminalShell')),
    env: () => shellEnv(process.env),
    cwd: () => access.root,
    maxSessions: behavior('terminalMaxSessions'),
    onData: (id, data) => emit('terminal:data', id, data),
    onExit: (id, code) => emit('terminal:exit', id, code),
  });
  terminals = shells;
  handle('terminal:start', (id, cols, rows) => shells.start(id, cols, rows));
  handle('terminal:kill', (id) => shells.kill(id));
  onSend('terminal:input', (id, data) => shells.input(id, data));
  onSend('terminal:resize', (id, cols, rows) => shells.resize(id, cols, rows));
  const historyRoot = join(userData, 'history');
  const host = createWorkspaceHost(access, caseInsensitive, {
    historyRoot,
    historyLimits: (await settings.get()).historyLimits,
    syncRoot: join(userData, 'sync'),
    agents: { profile: userData, bridge: join(__dirname, 'notes-mcp.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1') },
    deferBackground: true,
    selfEditing: selfSourceRoot !== null,
    onFilesChanged: (changes, source, editorSave) => sandbox.filesChanged(pathsOf(changes), source, editorSave),
    onEditorSaveStarted: () => sandbox.editorSaveStarted(),
    onClosed: () => {
      sandbox.clear();
      shells.killAll();
    },
    // Built beside main.cjs; unpacked from the asar archive, where a worker thread cannot load it.
    textIndexChannel: () => workerChannel(join(__dirname, 'text-index-worker.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')),
    inspector: workerInspector(join(__dirname, 'inspect-worker.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')),
  });
  workspaceHost = host;
  onSend('app:workspaceShown', (workspaceId) => {
    void scratch.cleanup(workspaceId).catch(() => logDiagnostic('scratch-cleanup-failed', {}));
    host.startBackground(workspaceId);
  });
  registerAccessHandlers(access, workspaceHost, new AppState(join(userData, 'workspace-state')), benchWorkspaceArg(), selfSourceRoot, async (reason, open) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return null;
    try {
      return await leaveWorkspace(win, reason, open);
    } catch (error) {
      dialog.showErrorBox('Could not open folder', error instanceof Error ? error.message : String(error));
      return null;
    }
  });
}

// Never accept an acknowledgement from a canceled request, even after a timeout.
let nextRequest = 0;
let leaving = false;
async function confirmFlush(win: BrowserWindow, request: number, reason: LeaveReason): Promise<boolean> {
  if (win.webContents.isCrashed()) return true;
  const prompt = new AbortController();
  let answer: boolean | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off = () => {};
  try {
    const reply = new Promise<boolean>((resolve) => {
      off = onSend('app:flushComplete', (id, safe) => {
        if (id !== request || answer !== undefined) return;
        answer = safe === true;
        resolve(answer);
        // A late acknowledgement dismisses either sheet. A failed save
        // always returns the user to their workspace.
        prompt.abort();
      });
      emit('app:flushBeforeClose', request, reason);
    });
    const result = await Promise.race([
      reply,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), behavior('closeFlushTimeoutMs')); }),
    ]);
    if (result !== null) return result;
    if (win.isDestroyed()) return false;

    // One sheet waits for the actual acknowledgement, without a repeating
    // timeout. Folder switches and reloads can never bypass the save check.
    const action = reason === 'quit' ? 'Quit' : reason === 'close' ? 'Close' : null;
    const show = (message: string, detail: string, buttons: string[]) => dialog.showMessageBox(win, {
      type: 'warning', message, detail, buttons, defaultId: 0, cancelId: 0, signal: prompt.signal,
    });
    const choice = await show(
      'Waiting for the editor',
      'Notes hasn’t confirmed that your edits are saved. This message will close when the editor responds. Choose Cancel to return to your notes.',
      action ? ['Cancel', action + ' Anyway…'] : ['Cancel'],
    );
    if (answer !== undefined) return answer;
    if (!action || choice.response !== 1 || win.isDestroyed()) return false;
    const confirm = await show(
      action + ' without confirming saves?',
      'Unsaved edits in any open tab may be lost, including edits that haven’t reached History. Only continue if the editor is stuck.',
      ['Cancel', action + ' Anyway'],
    );
    return answer ?? (confirm.response === 1 && !win.isDestroyed());
  } finally {
    clearTimeout(timer);
    off();
  }
}

/** One transition at a time. No workspace grant changes while the old renderer is still flushing. */
async function leaveWorkspace<T>(win: BrowserWindow, reason: LeaveReason, proceed: () => T | Promise<T>): Promise<T | null> {
  if (leaving) return null;
  leaving = true;
  const request = ++nextRequest;
  let committed = false;
  try {
    if (!(await confirmFlush(win, request, reason))) return null;
    const result = await proceed();
    committed = true;
    return result;
  } finally {
    leaving = false;
    if (!committed || reason === 'switch' || reason === 'reattach') emit('app:resume', request);
  }
}

function flushBeforeClose(win: BrowserWindow): void {
  let flushed = false;
  win.on('close', (event) => {
    if (flushed || isSmokeTest || workspaceClosed) return;
    event.preventDefault();
    void leaveWorkspace(win, 'close', () => {
      flushed = true;
      win.close();
    }).catch((error: unknown) => console.error('closing window failed', error));
  });
}

async function openWindow(settings: SettingsStore): Promise<void> {
  const defaultTheme = config.tokens.themes[config.tokens.defaultTheme];
  const placementFile = join(app.getPath('userData'), 'window-state.json');
  const placement = placeWindow(await readJson<unknown>(placementFile, null), screen.getAllDisplays().map((d) => d.workArea));
  const win = createMainWindow({
    isDev,
    backgroundColor: String(defaultTheme?.color?.bg ?? 'black'),
    onFormatAction: (action) => emit('app:formatAction', action),
    getLlmTasks: () => settings.shows('showAiTasks') ? llm?.runnableTasks() ?? [] : [],
    onLlmTask: (taskId) => emit('app:llmTask', taskId),
    placement,
  });
  trackWindowPlacement(win, placementFile);
  win.webContents.once('did-finish-load', () => {
    windowLoaded = true;
    showDamaged();
  });
  setIpcWindow(win);
  void nearby?.restore();
  const sandbox = webSandbox;
  if (sandbox) {
    guardWebFrames(win.webContents, {
      isLive: (token) => sandbox.isLive(token),
      isWorkspacePdf: (url) => isWorkspacePdfUrl(url, workspaceIdNow()),
      isHotkey: createKeymapMatcher(behavior('keymap'), process.platform === 'darwin'),
      onHotkey: (input) => emit('web:key', input),
    });
  }
  flushBeforeClose(win);
  // Losing the renderer also removes the UI for controlling local clients.
  const disconnect = () => {
    llm?.cancelAll();
    terminals?.killAll();
    workspaceHost?.disconnectAgents();
  };
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) disconnect();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    disconnect();
    logDiagnostic('render-process-gone', details);
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) void recoverRenderer(win);
  });
  win.on('closed', () => {
    windowLoaded = false;
    pendingCrashNotice = null;
    nearby?.close();
    disconnect();
    setIpcWindow(null);
  });

  if (isSmokeTest) {
    win.webContents.once('did-finish-load', () => void runSmokeChecks(win));
    win.webContents.once('did-fail-load', (_e, code, desc) => {
      console.error(`smoke: FAIL page did not load (${code} ${desc})`);
      app.exit(1);
    });
  }
}

/**
 * The window's page crashed. Reload once on its own, saying what was lost;
 * crashing again within `rendererReloadWindowMs` asks to Reload or Quit
 * instead, so a page that cannot start never loops. Buffers live only in the
 * page, so unsaved edits are gone: never claim otherwise.
 */
let lastAutoReload = Number.NEGATIVE_INFINITY;
let recoveringRenderer = false;
let pendingCrashNotice: (() => void) | null = null;
async function recoverRenderer(win: BrowserWindow): Promise<void> {
  if (recoveringRenderer) return;
  const reload = () => {
    lastAutoReload = Date.now();
    if (pendingCrashNotice) win.webContents.off('did-finish-load', pendingCrashNotice);
    const showNotice = () => {
      pendingCrashNotice = null;
      if (win.isDestroyed()) return;
      void dialog.showMessageBox(win, {
        type: 'warning',
        message: 'The Notes App window stopped unexpectedly and was reloaded',
        detail: 'Edits since the last successful save may have been lost. Auto-Save waits for a pause in typing. Check the file and its History for saved versions.',
      });
    };
    pendingCrashNotice = showNotice;
    win.webContents.once('did-finish-load', showNotice);
    win.webContents.reload();
  };
  if (Date.now() - lastAutoReload > behavior('rendererReloadWindowMs')) return reload();
  recoveringRenderer = true;
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      message: 'The Notes App window stopped working again',
      detail: 'Reload to try again, or quit. Edits since the last successful save may have been lost.',
    });
    if (win.isDestroyed()) return;
    if (response === 0) return reload();
    // The page cannot answer a flush request: close the workspace (the watcher must unsubscribe first) and quit.
    await workspaceHost?.close().catch((error: unknown) => logDiagnostic('close-after-crash', error));
    workspaceClosed = true;
    app.quit();
  } finally {
    recoveringRenderer = false;
  }
}

/**
 * `--smoke-test`: the page loads, the preload bridge is exposed, and the
 * @parcel/watcher native module loads from this build (packaged or not).
 * Exit code 0 when every check passes.
 */
async function runSmokeChecks(win: BrowserWindow): Promise<void> {
  const failures: string[] = [];
  const bridge = await win.webContents.executeJavaScript('typeof window.notesApi?.invoke').catch(() => 'error');
  if (bridge !== 'function') {
    failures.push(`preload bridge missing (window.notesApi.invoke is ${bridge})`);
  } else {
    // A real round trip through the sender check. IPC replies arrive in order, so the
    // page's own startup calls have also settled before the app exits.
    const name = await win.webContents
      .executeJavaScript('window.notesApi.invoke("app:getInfo").then((i) => i.name)')
      .catch((error: Error) => `error: ${error.message}`);
    if (name !== app.getName()) failures.push(`IPC round trip failed (${name})`);
  }
  try {
    const watcher = createRequire(__filename)('@parcel/watcher') as { subscribe?: unknown };
    if (typeof watcher.subscribe !== 'function') failures.push('@parcel/watcher loaded without subscribe()');
  } catch (error) {
    failures.push(`@parcel/watcher failed to load: ${(error as Error).message}`);
  }
  console.log(failures.length === 0 ? 'smoke: ok' : `smoke: FAIL\n  ${failures.join('\n  ')}`);
  app.exit(failures.length === 0 ? 0 : 1);
}

void app.whenReady().then(async () => {
  if (!primaryInstance) return;
  if (isDev && !app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'public', 'icon.png'));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => callback(permitted(permission, details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, details) => permitted(permission, details.requestingUrl ?? origin));
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${YOUTUBE_EMBED_ORIGIN}/embed/*`] }, (details, callback) =>
    callback({ requestHeaders: { ...details.requestHeaders, Referer: YOUTUBE_REFERER } }),
  );

  setMenu();
  const settings = registerAppHandlers();
  // The native context menu reads AI tasks synchronously: have them before the window can be right-clicked.
  await Promise.all([registerWorkspace(settings), llm?.getConfig().catch(() => {})]);
  await openWindow(settings);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openWindow(settings);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Quit only after the watcher has unsubscribed: tearing down with a live
// @parcel/watcher subscription aborts the process from native code.
let workspaceClosed = false;
let quitting = false;
app.on('before-quit', (event) => {
  if (workspaceClosed || !workspaceHost) return;
  event.preventDefault();
  if (quitting || leaving) return;
  quitting = true;
  const host = workspaceHost;
  const shutdown = async () => {
    nearby?.close();
    await host.close();
    workspaceClosed = true;
    app.quit();
  };
  const win = BrowserWindow.getAllWindows()[0];
  const done = win && !isSmokeTest ? leaveWorkspace(win, 'quit', shutdown) : shutdown();
  void done.catch((error: unknown) => console.error('closing workspace failed', error)).finally(() => { quitting = false; });
});
