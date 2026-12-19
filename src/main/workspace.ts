import type { HistoryLimits } from '../contracts/theme-engine';
import { defaultLimits, MiB } from '../shared/history-limits';
import { BrowserWindow, clipboard, dialog, shell } from 'electron';
import { cloneSource, createSync, type Clone } from './sync';
import { importDrop } from './import-drop';
import { openFolder } from './open-folder';
import { toWsPath } from '../shared/workspace-path';
import { dirname, join } from 'node:path';
import { AGENT_GUIDE } from '../shared/agent-guide';
import { createAgentSupport } from './agent-support';
import type { WorkspaceInfo } from '../contracts/access';
import type { FileStat, WsPath } from '../contracts/paths';
import type { BoardNeighbour } from '../contracts/reference-index';
import type { FileChange } from '../contracts/watcher';
import type { ScanSummary } from '../contracts/workspace-scanner';
import type { MutationHooks, MutationResult } from '../contracts/write-path';
import { behavior } from '../shared/config';
import { createIgnoreMatcher } from '../shared/ignore';
import { parseKanban } from '../shared/kanban-format';
import { linkedTasks, sourceAnchor } from '../shared/kanban-format/tasks';
import type { Access } from './access';
import type { AppState } from './app-state';
import { createHistory, type History } from './history';
import { emit, handle, onSend } from './ipc';
import { createOperationStack, type OperationStack } from './operation-stack';
import { createReferenceIndex, type ReferenceIndex } from './reference-index';
import { createTextIndex, type TextIndex, type TextIndexChannel } from './text-index';
import { buildBundle } from './context-bundler';
import { boardNeighbours } from './reference-index/boards';
import { synthesizeArchitectureCanvas } from './self-host';
import { createSelfChanges, createWatcher, type SupervisedWatcher, superviseWatcher } from './watcher';
import { Scanner } from './workspace-scanner';
import { createWritePath, type WritePath } from './write-path';
import type { Inspector } from './write-path/inspect';
import { logDiagnostic } from './diagnostics';

/**
 * Composition for one open workspace: access grants the root, then the watcher,
 * scanner and write-path start against it. Not a block: the glue that wires
 * blocks through their contracts.
 */
interface Session {
  sync: ReturnType<typeof createSync> | null;
  agents: ReturnType<typeof createAgentSupport> | null;
  /** Subscribes after the first listing (that can take seconds on a large workspace) and resubscribes after errors. */
  watcher: SupervisedWatcher;
  scanner: Scanner;
  writePath: WritePath;
  history: History;
  refs: ReferenceIndex;
  /** Null when the host was made without a text-index channel (tests that do not search). */
  text: TextIndex | null;
  ops: OperationStack;
  scan: Promise<ScanSummary>;
  /** Releases the open-time background pass; idempotent. */
  startBackground(): void;
}

export interface WorkspaceHost {
  setHistoryLimits(limits: HistoryLimits): Promise<void>;
  open(folder: string): Promise<WorkspaceInfo>;
  clone(source: Clone, parent: string): Promise<WorkspaceInfo>;
  close(): Promise<void>;
  disconnectAgents(): void;
  /** The open session's history, for tests. */
  readonly history: History | null;
  /** The open session's write-path, for capability-checked main-process bridges. */
  readonly writePath: WritePath | null;
  /** Snapshot of the open session's scanned workspace entries. */
  entries(): readonly FileStat[];
  /** `app:workspaceShown`: the renderer painted this workspace, so the background pass may start. */
  startBackground(workspaceId: string): void;
}

export interface WorkspaceHostOptions {
  /** `history/` in app data; each workspace keeps `history/<workspace-id>/` (VISION Clarification 6). */
  historyRoot: string;
  historyLimits?: HistoryLimits;
  syncRoot?: string;
  agents?: { profile: string; bridge: string };
  /**
   * Hold the scanner's content pass and history's index load until
   * `startBackground` (the app). Without it they start once the listing is done
   * (tests, which have no renderer).
   */
  deferBackground?: boolean;
  /**
   * Every file change, the app's own writes and outside ones alike (web-sandbox hot reload & trust checks).
   * `editorSave` marks a save from the renderer's editor, with the SHA-256 of the bytes it wrote.
   */
  onFilesChanged?(changes: FileChange[], source: 'self' | 'external', editorSave?: { path: WsPath; hash: string }): void;
  /** An editor save is about to write; the returned function is called once it has finished or failed. */
  onEditorSaveStarted?(): () => void;
  /** The open workspace is closing or being replaced (web-sandbox revokes its tokens). */
  onClosed?(): void;
  /** The text index's worker thread (Phase 6 decision 1); without it, nothing is searchable. */
  textIndexChannel?(): TextIndexChannel;
  /** Reads PDFs, archives and SQLite files, each in a worker with limits; without it, in process (tests). */
  inspector?: Inspector;
  /** Self-editing tools are offered (a development build with the app's source); `app:generateSelfCanvas` refuses without it. */
  selfEditing?: boolean;
}

export function createWorkspaceHost(access: Access, caseInsensitive: boolean, hostOptions: WorkspaceHostOptions): WorkspaceHost {
  let session: Session | null = null;
  let limits = hostOptions.historyLimits ?? defaultLimits();

  const close = async () => {
    const s = session;
    session = null;
    hostOptions.onClosed?.();
    access.close();
    if (!s) return;
    await s.sync?.close();
    await s.agents?.close().catch((error) => console.error('Agent cleanup failed', error));
    await s.watcher.close();
    s.refs.close();
    await s.text?.close();
    await s.ops.close();
    await s.history.close();
  };

  const open = async (folder: string, cloned?: Awaited<ReturnType<Clone['download']>>) => {
    performance.mark('workspace:open');
    const info = await access.open(folder, close);
    const root = access.root!;
    // A deferred operation must never resolve a path against a subsequent grant.
    const grant = {
      async resolve(path: WsPath, mode?: 'existing' | 'new') {
        if (access.workspace?.sessionId !== info.sessionId) throw new Error('Workspace session has ended');
        return access.resolve(path, mode);
      },
    };
    const ignoreGlobs = behavior('watcherIgnoreGlobs');
    const textSizeLimitBytes = behavior('textSizeLimitBytes');
    let startBackground = () => {};
    const background = hostOptions.deferBackground ? new Promise<void>((resolve) => (startBackground = resolve)) : Promise.resolve();
    const scanner = new Scanner({
      root,
      caseInsensitive,
      ignored: createIgnoreMatcher(ignoreGlobs),
      textSizeLimitBytes,
      contentAfter: background,
      onProgress: (progress) => emit('scanner:progress', progress),
    });
    const selfChanges = createSelfChanges(caseInsensitive);
    const history = createHistory({
      dir: join(hostOptions.historyRoot, info.id),
      access: grant,
      caseInsensitive,
      ignored: createIgnoreMatcher(ignoreGlobs),
      textSizeLimitBytes,
      sessionIdleMs: behavior('historySessionIdleMs'),
      sessionIntervalMs: behavior('historySessionIntervalMs'),
      maxBytes: limits.versionsMiB * MiB,
      loadAfter: Promise.all([scanner.listed, background]),
      onChanged: (path) => emit('history:changed', path),
    });
    scanner.register(history.consumer);
    let ops: OperationStack | null = null;
    const refs = createReferenceIndex({
      access: grant,
      caseInsensitive,
      textSizeLimitBytes,
      largeFileHashEdgeBytes: behavior('largeFileHashEdgeBytes'),
      tombstoneWindowMs: behavior('tombstoneWindowMs'),
      tombstoneMinBytes: behavior('tombstoneMinBytes'),
      onChanged: () => emit('refs:changed'),
      onMovedOutside: (moves) =>
        void ops
          ?.externalMoves(moves)
          .then((operation) => operation && emit('refs:movedOutside', { moves, operation }))
          .catch((error: unknown) => console.error('rewriting references after an outside move failed', error)),
    });
    scanner.register(refs.consumer);
    const text = hostOptions.textIndexChannel
      ? createTextIndex({
        root,
        caseInsensitive,
        textSizeLimitBytes,
        ignoreGlobs,
        channel: hostOptions.textIndexChannel(),
        restart: hostOptions.textIndexChannel,
        restartLimit: behavior('indexRestartLimit'),
        restartBackoffMs: behavior('indexRestartBackoffMs'),
        stableResetMs: behavior('indexStableResetMs'),
        onReady: () => emit('search:ready'),
        onFailed: () => emit('search:failed'),
      })
      : null;
    if (text) scanner.register(text.consumer);
    // History records first; the reference index re-reads after.
    const hooks: MutationHooks = {
      beforeOverwrite: (path) => history.hooks.beforeOverwrite(path),
      afterWrite: async (path, text, source) => {
        await history.hooks.afterWrite(path, text, source);
        await refs.hooks.afterWrite(path, text, source);
      },
      beforeDelete: (path) => history.hooks.beforeDelete(path),
      afterMove: async (from, to) => {
        await history.hooks.afterMove(from, to);
        await refs.hooks.afterMove(from, to);
      },
    };
    const external = (changes: FileChange[]) => {
      if (session?.scanner !== scanner) return;
      scanner.apply(changes);
      emit('watcher:externalChanges', changes);
      void history.recordExternal(changes);
      refs.applyChanges(changes, 'external');
      text?.applyChanges(changes);
      hostOptions.onFilesChanged?.(changes, 'external');
    };
    const writePath = createWritePath({
      onSynced: external,
      access: grant,
      hooks,
      watcher: selfChanges,
      trash: (absolute) => shell.trashItem(absolute),
      textSizeLimitBytes,
      renameRetryCount: behavior('renameRetryCount'),
      renameRetryBackoffMs: behavior('renameRetryBackoffMs'),
      caseInsensitive,
      ignored: createIgnoreMatcher(ignoreGlobs),
      inspect: hostOptions.inspector,
      onMutated: (changes, info) => {
        scanner.apply(changes);
        refs.applyChanges(changes, 'self');
        text?.applyChanges(changes);
        hostOptions.onFilesChanged?.(changes, 'self', info?.editorSave);
      },
    });
    ops = createOperationStack({ writePath, history, trashUndoMaxBytes: limits.trashMiB * MiB, operationMaxBytes: limits.operationsMiB * MiB, access: grant, references: refs, caseInsensitive, onChanged: (list) => emit('ops:changed', list) });
    const scan = scanner.start();
    void scanner.listed.then(() => performance.mark('workspace:listed'));
    scan.catch((error: unknown) => console.error('workspace-scanner failed', error));
    // The tree needs only the listing. The watcher subscribes after it, because on
    // Windows its initial scan competes with the listing for seconds. Once live, a
    // second listing (`reconcile`) reports anything that changed in between. That
    // is a full walk, so it is part of the background pass, after the first paint.
    let reconciled: () => void = () => {};
    const reconcileDone = new Promise<void>((resolve) => (reconciled = resolve));
    /** A second listing: what changed while the watcher was not live (subscribing, or restarting after an error). */
    const catchUp = () => (session?.scanner === scanner ? scanner.reconcile() : Promise.resolve([])).then((changes) => {
      if (session?.scanner !== scanner) return;
      const missed = changes.filter((c) => !selfChanges.isSelf(c));
      if (!missed.length) return;
      emit('watcher:externalChanges', missed);
      void history.recordExternal(missed);
      refs.applyChanges(missed, 'external');
      text?.applyChanges(missed);
      hostOptions.onFilesChanged?.(missed, 'external');
    });
    const watcher = superviseWatcher({
      after: scanner.listed,
      start: (onError) => createWatcher({ root, caseInsensitive, ignoreGlobs, selfChanges, onError }),
      onLive: (handle, restarted) => {
        if (session?.scanner !== scanner) return;
        handle.onExternalChanges(external);
        if (restarted) {
          void catchUp().catch((error: unknown) => logDiagnostic('reconcile-failed', error));
          return;
        }
        performance.mark('watcher:live');
        void background
          .then(catchUp)
          .then(() => performance.mark('workspace:reconciled'))
          .catch((error: unknown) => logDiagnostic('reconcile-failed', error))
          .finally(reconciled);
      },
      onState: (state) => {
        // Idle (the idleCpu probe) does not wait for a watcher that is not live.
        if (state !== 'live') reconciled();
        if (session?.scanner === scanner) emit('watcher:state', state);
      },
      onError: (error) => logDiagnostic('watcher-failed', error),
      restartLimit: behavior('watcherRestartLimit'),
      restartBackoffMs: behavior('watcherRestartBackoffMs'),
      stableResetMs: behavior('watcherStableResetMs'),
    });
    const agents = hostOptions.agents ? createAgentSupport({
      ...hostOptions.agents, root, info, scanner, writePath, text,
      refs, ops,
      check: (id, paths) => emit('agents:check', info.sessionId, id, paths),
      saved: (path, created) => emit('agents:saved', info.sessionId, path, created),
      changed: (status) => emit('agents:changed', info.sessionId, status),
    }) : null;
    const sync = hostOptions.syncRoot ? createSync({
      root, cloned, file: join(hostOptions.syncRoot, info.id + '.json'), writer: writePath,
      trash: path => shell.trashItem(path),
      copy: code => clipboard.writeText(code),
      changed: status => emit('sync:changed', info.sessionId, status),
    }) : null;
    session = { sync, agents, watcher, scanner, writePath, history, refs, text, ops, scan, startBackground };
    if (sync && cloned) {
      const result = await sync.restore();
      if (result.error) dialog.showErrorBox('The copy opened without sync', result.error);
    } else if (sync) void scanner.listed.then(() => {
      if (session?.sync === sync) return sync.restore();
    }).catch(error => console.error('Sync startup failed', error));
    // The idleCpu probe waits for this: idle starts once the open-time pass is done, the text index included.
    void Promise.all([scan, history.ready, reconcileDone, text?.ready])
      .then(() => refs.settled())
      .then(() => performance.mark('workspace:background'));
    emit('access:workspaceChanged', info);
    return info;
  };

  const current = (sessionId?: string): Session => {
    if (!session) throw new Error('No workspace is open');
    if (sessionId !== undefined && sessionId !== access.workspace?.sessionId) throw new Error('Workspace session has ended');
    return session;
  };

  function syncSession(id: string) {
    const sync = current(id ?? '').sync;
    if (!sync) throw new Error('Sync unavailable.');
    return sync;
  }
  handle('sync:status', id => syncSession(id).status());
  handle('sync:action', async (id, action) => {
    const sync = syncSession(id);
    const win = BrowserWindow.getFocusedWindow();
    if (action.kind === 'createCloud' || action.kind === 'joinCloud') {
      const create = action.kind === 'createCloud';
      const options: Electron.OpenDialogOptions = {
        title: create ? 'Choose a cloud location for a new workspace copy' : 'Select an existing Notes App cloud copy',
        buttonLabel: create ? 'Create cloud copy' : 'Join cloud copy',
        properties: ['openDirectory', 'createDirectory'],
      };
      const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) return sync.status();
      if (!create) {
        syncSession(id);
        const confirm: Electron.MessageBoxOptions = {
          type: 'warning', buttons: ['Cancel', 'Link and sync'], defaultId: 0, cancelId: 0,
          message: `Merge “${access.workspace!.label}” with this cloud copy?`,
          detail: 'Existing files from this workspace will be sent to the cloud copy. Choose Clone instead to keep this workspace separate.',
        };
        const choice = win ? await dialog.showMessageBox(win, confirm) : await dialog.showMessageBox(confirm);
        if (choice.response !== 1) return sync.status();
      }
      return syncSession(id).action(action, picked.filePaths[0]);
    }
    if (action.kind === 'host' || action.kind === 'pair') {
      const options: Electron.MessageBoxOptions = {
        type: 'question', buttons: ['Cancel', 'Enable sync'], defaultId: 0, cancelId: 0,
        message: `Share “${access.workspace!.label}” over the local network?`,
        detail: action.kind === 'host'
          ? 'Anyone with this pairing code on the same network can read, change and delete synced files while the workspace is open.'
          : 'This merges existing files from this workspace with the main computer now. Choose Clone instead to keep this workspace separate.',
      };
      const choice = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      if (choice.response !== 1) return sync.status();
    }
    return syncSession(id).action(action);
  });

  function agentSession(sessionId: string) {
    const agents = current(sessionId ?? '').agents;
    if (!agents) throw new Error('Agent support unavailable.');
    return agents;
  }
  handle('agents:copyConfig', (id, client) => clipboard.writeText(agentSession(id).config(client)));
  handle('agents:guide', (sessionId) => current(sessionId ?? '').writePath.createFile(toWsPath('AGENTS.md'), AGENT_GUIDE));
  handle('agents:status', (sessionId) => agentSession(sessionId).status());
  handle('agents:mode', (sessionId, mode) => agentSession(sessionId).setMode(mode));
  onSend('agents:checked', (sessionId, id, clean) => {
    if (sessionId === access.workspace?.sessionId) session?.agents?.checked(id, clean);
  });
  onSend('agents:active', (sessionId, path) => {
    if (sessionId === access.workspace?.sessionId) session?.agents?.setActive(path);
  });

  handle('access:openFolder', async (path, target, sessionId) => {
    current(sessionId ?? '');
    const folder = await access.resolve(toWsPath(path));
    current(sessionId ?? '');
    await openFolder(folder, target);
  });
  handle('scanner:getEntries', async () => {
    const s = current();
    await s.scanner.listed;
    return s.scanner.list();
  });
  handle('fs:readText', async (path, sessionId) => {
    const s = current(sessionId);
    const result = await s.writePath.readText(path);
    // A buffer that reads may have reloaded: its next unsaved snapshot starts a new version.
    s.history.noteRead(path);
    return result;
  });
  handle('fs:readPreview', (path, maxBytes) => current().writePath.readPreview(path, maxBytes));
  handle('fs:pdfPages', (path) => current().writePath.pdfPages(path));
  handle('fs:readBytes', (path, offset, length) => current().writePath.readBytes(path, offset, length));
  handle('fs:inspectArchive', (path) => current().writePath.inspectArchive(path, behavior('archivePreviewLimitBytes')));
  handle('fs:readArchiveEntry', (path, entryPath) => current().writePath.readArchiveEntry(path, entryPath, behavior('archivePreviewLimitBytes')));
  handle('fs:inspectSqlite', (path) => current().writePath.inspectSqlite(path));
  handle('fs:querySqlite', (path, sql, limit) => current().writePath.querySqlite(path, sql, limit || behavior('sqliteMaxRows')));
  handle('app:generateSelfCanvas', async (targetPath): Promise<MutationResult> => {
    if (!hostOptions.selfEditing) return { ok: false, reason: 'denied', message: 'Self-editing is not available in this build' };
    const s = current();
    const root = access.root;
    if (!root) return { ok: false, reason: 'denied', message: 'No workspace is open' };
    const text = await synthesizeArchitectureCanvas(root);
    const existing = await s.writePath.readText(targetPath);
    if (existing.ok) {
      return s.writePath.writeText({ path: targetPath, text, bom: existing.content.bom, expectedMtimeMs: existing.content.mtimeMs });
    }
    return s.writePath.createFile(targetPath, text);
  });
  handle('fs:writeText', (request, sessionId) => {
    const { writePath } = current(sessionId ?? '');
    const done = hostOptions.onEditorSaveStarted?.();
    return writePath.writeText(request, { editor: true }).finally(() => done?.());
  });
  handle('fs:backUpDocument', (path, backup, mtime, sessionId) => current(sessionId ?? '').writePath.backUpDocument(path, backup, mtime));
  handle('fs:importDrop', (dir, source, sessionId) => {
    const s = current(sessionId ?? '');
    return importDrop(dir, source, access.root!, caseInsensitive, s.writePath, async (path) => {
      current(sessionId);
      await shell.trashItem(path);
    });
  });
  handle('fs:createFile', (path, text) => current().writePath.createFile(path, text));
  handle('fs:createFolder', (path) => current().writePath.createFolder(path));
  handle('fs:copy', (from, to) => current().writePath.copy(from, to));
  handle('fs:move', (request) => {
    // A folder move waits for history's whole index.
    current().startBackground();
    return current().writePath.move(request);
  });
  handle('fs:trash', (path) => current().writePath.trash(path));
  handle('history:list', (path) => current().history.list(path));
  handle('history:readBlob', (hash) => current().history.readBlob(hash));
  handle('history:listDeleted', () => {
    current().startBackground();
    return current().history.listDeleted();
  });
  handle('history:recordLocalUnsaved', (path, text, sessionId) => current(sessionId ?? '').history.recordLocalUnsaved(path, text));
  handle('ops:move', (from, to, options) => {
    current().startBackground();
    return current().ops.move(from, to, options);
  });
  handle('ops:trash', (path) => current().ops.trash(path));
  handle('ops:repairReference', (source, raw, target) => current().ops.repairReference(source, raw, target));
  handle('ops:addTask', (request, sessionId) => current(sessionId ?? '').ops.addTask(request));
  /** Current text of a file for the reference index, or null. */
  const readOrNull = (s: Session) => async (path: WsPath) => {
    const r = await s.writePath.readText(path);
    return r.ok ? r.content.text : null;
  };
  // The reference index is built by the background pass; asking for it starts that pass.
  handle('refs:tasks', async (path, sessionId) => {
    const s = current(sessionId ?? '');
    s.startBackground();
    const boards = (await s.refs.taskBoards()).filter((p) => p !== path);
    const incoming = new Map<WsPath, Set<string>>();
    for (const link of await s.refs.incoming(path)) {
      if (link.kind !== 'mdLink' || !sourceAnchor(link.raw) || !boards.includes(link.source)) continue;
      const urls = incoming.get(link.source) ?? new Set<string>();
      urls.add(link.raw);
      incoming.set(link.source, urls);
    }
    const tasks = [];
    for (const [board, urls] of incoming) {
      const text = await readOrNull(s)(board);
      if (text !== null) tasks.push(...linkedTasks(board, parseKanban(text), urls));
    }
    return { boards, tasks };
  });
  handle('refs:incoming', (path) => {
    current().startBackground();
    return current().refs.incoming(path);
  });
  handle('refs:outgoing', (path) => {
    current().startBackground();
    return current().refs.outgoing(path);
  });
  handle('refs:boardNeighbours', async (path) => {
    const s = current();
    s.startBackground();
    const out: BoardNeighbour[] = [];
    for (const { board, nodeIds } of await s.refs.boardsShowing(path)) {
      const text = await readOrNull(s)(board);
      if (text !== null) out.push(...boardNeighbours(board, text, nodeIds));
    }
    return out;
  });
  handle('refs:planMove', (from, to, skip) => {
    const s = current();
    s.startBackground();
    return s.refs.planMove(from, to, skip, readOrNull(s));
  });
  handle('refs:broken', () => {
    const s = current();
    s.startBackground();
    return s.refs.broken(readOrNull(s));
  });
  handle('search:query', (query, limit, verifyAll) => {
    const s = current();
    s.startBackground();
    return s.text ? s.text.search(query, limit, verifyAll) : Promise.resolve({ hits: [], total: 0, ready: false });
  });
  handle('search:snippets', (query, paths) => current().text?.snippets(query, paths) ?? Promise.resolve({}));
  handle('search:retry', () => current().text?.retry());
  handle('watcher:state', () => session?.watcher.state() ?? 'starting');
  handle('watcher:retry', () => current().watcher.retry());
  handle('bundle:build', async (request, sessionId) => {
    const s = current(sessionId);
    s.startBackground();
    const entries = s.scanner.list().filter((f) => f.kind === 'file');
    const max = behavior('textSizeLimitBytes');
    const oversized = new Set(entries.filter((f) => f.size > max).map((f) => f.path));
    return buildBundle(request, {
      read: async (path) => {
        if (oversized.has(path)) return null;
        const read = await s.writePath.readText(path);
        return read.ok && read.content.readOnly !== 'tooLarge' ? read.content.text : null;
      },
      incoming: (path) => s.refs.incoming(path),
      outgoing: (path) => s.refs.outgoing(path),
      files: () => entries.map((f) => f.path),
      workspaceLabel: access.workspace?.label ?? '',
      caseInsensitive,
      maxBytes: behavior('bundleMaxBytes'),
    });
  });
  handle('bundle:copy', (text) => clipboard.writeText(text));
  handle('ops:restore', (path, hash) => current().ops.restore(path, hash));
  handle('ops:list', () => current().ops.list());
  handle('ops:undo', (id, force) => current().ops.undo(id, force));
  handle('ops:redo', (id, force) => current().ops.redo(id, force));

  return {
    open,
    async setHistoryLimits(next) {
      limits = next;
      if (session) await Promise.all([
        session.history.setMaxBytes(next.versionsMiB * MiB),
        session.ops.setLimits(next.operationsMiB * MiB, next.trashMiB * MiB),
      ]);
    },
    async clone(source, parent) {
      if (!hostOptions.syncRoot) throw new Error('Sync unavailable.');
      const cloned = await source.download(parent, dirname(hostOptions.syncRoot));
      return open(cloned.root, cloned);
    },
    close,
    disconnectAgents() {
      void session?.agents?.setMode('off').catch((error) => console.error('Agent cleanup failed', error));
    },
    get history() {
      return session?.history ?? null;
    },
    get writePath() {
      return session?.writePath ?? null;
    },
    entries() {
      return session ? session.scanner.list() : [];
    },
    startBackground(workspaceId) {
      if (session && access.workspace?.id === workspaceId) session.startBackground();
    },
  };
}

/** access:* and appState:* handlers. `benchWorkspace` (from `--bench-workspace`) replaces the last workspace. */
export function registerAccessHandlers(
  access: Access,
  host: WorkspaceHost,
  appState: AppState,
  benchWorkspace: string | null,
  selfSourceRoot: string | null = null,
  transition: (reason: 'switch' | 'reattach', open: () => Promise<WorkspaceInfo>) => Promise<WorkspaceInfo | null> = (_, open) => open(),
): void {
  let starting: Promise<WorkspaceInfo | null> | null = null;
  const restore = async () => {
    const folder = benchWorkspace ?? (await access.lastWorkspacePath());
    return folder ? host.open(folder) : null;
  };
  handle('sync:clone', async (id, source) => {
    const check = () => {
      if ((access.workspace?.sessionId ?? null) !== id) throw new Error('Workspace session has ended.');
    };
    check();
    const win = BrowserWindow.getFocusedWindow();
    const pick = async (title: string, buttonLabel: string) => {
      const options: Electron.OpenDialogOptions = { title, buttonLabel, properties: ['openDirectory', 'createDirectory'] };
      const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      check();
      return picked.canceled ? undefined : picked.filePaths[0];
    };
    let clone: Clone;
    if (source.kind === 'cloud') {
      const folder = await pick('Choose the Notes App cloud copy', 'Select cloud copy');
      if (!folder) return;
      clone = await cloneSource({ folder });
    } else if (source.kind === 'network') {
      const options: Electron.MessageBoxOptions = {
        type: 'question', buttons: ['Cancel', 'Connect'], defaultId: 0, cancelId: 0,
        message: 'Connect to the main computer?', detail: 'Use a pairing code from a computer you trust. The new copy will open in its own workspace.',
      };
      const choice = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
      check();
      if (choice.response !== 1) return;
      clone = await cloneSource({ code: source.code });
    } else throw new Error('Unknown clone source.');
    check();
    const parent = await pick(`Choose where to create “${clone.name}”`, `Clone “${clone.name}” here`);
    if (parent) await transition('switch', () => {
      check();
      return host.clone(clone, parent);
    });
  });
  handle('access:openWorkspaceDialog', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory'] };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const folder = picked.canceled ? undefined : picked.filePaths[0];
    return folder ? transition('switch', () => host.open(folder)) : null;
  });
  handle('access:openLastWorkspace', async () => {
    if (access.workspace) return access.workspace;
    // Renderer remounts (including Strict Mode) share a single startup scan.
    return starting ??= restore().finally(() => { starting = null; });
  });
  handle('access:openSelfSource', async () => (selfSourceRoot ? transition('switch', () => host.open(selfSourceRoot)) : null));
  handle('access:getWorkspace', () => access.workspace);
  handle('access:listReattachCandidates', () => access.reattachCandidates());
  handle('access:reattach', (workspaceId) => transition('reattach', async () => {
    const root = access.root;
    await access.reattach(workspaceId);
    if (!root) throw new Error('No workspace is open');
    // Reopen under the old id, so history, scanner and watcher all follow it.
    // Preserve the first session's History on disk. It may contain edits or deleted files.
    return host.open(root);
  }));
  handle('appState:get', (workspaceId, key) => appState.get(workspaceId, key));
  handle('appState:set', (workspaceId, key, value) => appState.set(workspaceId, key, value));
}
