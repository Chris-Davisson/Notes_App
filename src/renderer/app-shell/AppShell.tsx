import { MiB } from '../../shared/history-limits';
import { editorHistory } from '../buffer-store/editor-history';
import { Nearby } from './Nearby';
import { LiveUpdatesNotice } from './LiveUpdatesNotice';
import type { SyncDirection } from '../../contracts/sync';
import { syncAction, syncSummary, transfers, useSyncStatus } from '../sync';
import { createDropHandler } from './drops';
import { preferredView } from '../../shared/file-kind/views';
import { fileKindOf } from '../../shared/file-kind';
import { AppendNotePrompt } from './AppendNotePrompt';
import { appendToNote } from './note-actions';
import { NewFilePrompt } from './NewFilePrompt';
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { WorkspaceInfo } from '../../contracts/access';
import { AUTO_UPDATE_LINKS_KEY, type AppInfo, type EditAction } from '../../contracts/app';
import type { FileBuffer } from '../../contracts/buffer-store';
import type { Bundle, BundleScope } from '../../contracts/context-bundler';
import type { LlmConfig, LlmTaskInvocation } from '../../contracts/llm';
import type { LinkedTask, MoveOptions, OperationSummary } from '../../contracts/operation-stack';
import type { Layout, LayoutCommand, PaneNode, SplitEdge, Tab, TabContent } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import type { MovedOutside, MovePlan } from '../../contracts/reference-index';
import { isLook, type ViewMode, type ViewServices } from '../../contracts/view-renderers';
import type { WhiteboardFiles } from '../../contracts/views';
import type { Command, CommandRegistry } from '../../contracts/command-palette';
import { behavior, getConfig } from '../../shared/config';
import { effectiveKeymap } from '../../shared/keymap';
import { EMPTY_KANBAN } from '../../shared/kanban-format';
import { taskBundle } from '../../shared/kanban-format/task-bundle';
import { isSafeFileName, wsBasename, wsDirname, wsDuplicateName, wsIsWithin, wsJoin, wsPathKey } from '../../shared/workspace-path';
import { createBufferStore, type BufferStoreHandle } from '../buffer-store';
import { CommandPalette, type PaletteMode } from '../command-palette/CommandPalette';
import { createCommandRegistry } from '../command-palette/registry';
import { createConflictFatigue } from '../conflict-bar/fatigue';
import { createFileTree, type FileTreeHandle } from '../file-tree';
import { readingPlaces } from '../view-renderers/reading-places';
import { FileTreeView } from '../file-tree/FileTreeView';
import { ExternalChanges } from '../history-view/ExternalChanges';
import { FileIconTheme, Icon } from '../styles/Icon';
import { LinksPanel } from '../links-panel/LinksPanel';
import { api } from '../ipc';
import { activeTab, applyLayout, emptyLayout, findPane, panesOf, restoreLayout, sameContent } from '../pane-layout/model';
import { PaneLayoutView } from '../pane-layout/PaneLayoutView';
import { createTerminalSessions } from '../terminal-view/sessions';
import { createThemeEngine } from '../theme-engine';
import { ThemeContext } from '../theme-engine/context';
import { setSettingsPage } from '../theme-engine/settings-page';
import { shellModeOf, shows } from '../../contracts/theme-engine';
import { readNote } from '../../shared/note-html/note';
import { dispatchActiveFormat } from '../view-renderers/active-format';
import { llmSource } from '../view-renderers/llm-source';
import { requestReveal, requestTitleFocus } from '../view-renderers/reveal';
import { canMakeTask, taskSource, type TaskSource } from '../view-renderers/task-source';
import { allowedViewsFor, needsBuffer, viewRuleFor } from '../view-renderers/rules';
import { dispatchFocusedEdit, getUndoRedo, useUndoRedo } from '../view-renderers/undo-redo';
import { preloadView } from '../view-renderers/ViewRenderer';
import { pendingPageEdits } from '../whiteboard-view/page-draft';
import { CardEditor, TextCardEditor } from './CardEditor';
import { BinderSidebar } from './BinderSidebar';
import { BundlePrompt } from './BundlePrompt';
import { TaskPrompt } from './TaskPrompt';
import { MovePrompt } from './MovePrompt';
import { StartPane, Welcome, WorkspaceActions } from './WorkspaceActions';
import { articleTemplate } from '../../shared/article';
import { openForEditing, PaneView, titleOf } from './PaneView';
import { ReattachPrompt, RecentOperations } from './Sidebar';
import { baseToken } from '../tokens';
import { clampSidebarWidth } from './sidebar-width';
import { RecoveryNotices, useWorkspaceExit } from './recovery';
import { ViewBoundary } from './ViewBoundary';
import { useTabHolds } from './tab-holds';
import { useTreeHistory } from './tree-history';
import { executeLlmInvocation, revertLlmEdit, type LlmDoneState } from './llm-runner';
import './app-shell.css';

/** Per workspace: the pane session (Phase 3 decision 4). */
const LAYOUT_KEY = 'pane.layout';
/** Phase 1's restored file; read once to seed a session that has none. */
const LAST_PATH_KEY = 'pane.lastPath';
/** What New Board writes: an empty JSON Canvas file. */
const EMPTY_BOARD = '{\n\t"nodes": [],\n\t"edges": []\n}\n';

const newId = () => crypto.randomUUID();

interface MovePromptState {
  from: WsPath;
  to: WsPath;
  plan: MovePlan;
  skip: WsPath[];
  resolve(choice: MoveOptions | null): void;
}

/**
 * Block: app-shell (renderer). Composition root: the file tree plus
 * pane-layout, with view-renderers in every pane.
 */
export function AppShell() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const editActionRef = useRef<((action: EditAction) => void) | null>(null);
  const theme = useMemo(() => createThemeEngine(api, getConfig().tokens, document.documentElement), []);
  const registry = useMemo(() => (info ? createCommandRegistry(behavior('keymap'), info.platform === 'darwin') : null), [info]);
  const cycleTheme = useCallback(() => void theme.cycle(), [theme]);

  useEffect(() => {
    // The chosen theme is on the root before the app first paints.
    void Promise.all([api.invoke('app:getInfo'), theme.start()]).then(([i]) => setInfo(i));
    const off = api.on('access:workspaceChanged', setWorkspace);
    void api.invoke('access:openLastWorkspace').then((w) => w && setWorkspace((prev) => prev ?? w)).catch((e: unknown) => console.error('Could not restore workspace', e));
    return off;
  }, [theme]);

  // App hotkeys win over editors: the capture phase sees the key first (Phase 3 decision 6).
  useEffect(() => {
    if (!registry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('dialog[open]')) return;
      // The tree queues these keys behind pending file operations. Inline
      // rename/create fields keep native text undo, including with a custom keymap.
      if (!document.body.inert && e.target instanceof Element && e.target.closest('.file-tree') &&
          (e.metaKey || e.ctrlKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) return;
      if (document.body.inert || registry.dispatch(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    // Hotkeys pressed inside a Live Web page reach main, not this window (Phase 5 decision 9).
    const offWeb = api.on('web:key', (input) => registry.dispatch(input));
    const offFormat = api.on('app:formatAction', (action) => dispatchActiveFormat(action));
    const offEdit = api.on('app:editAction', (action) => {
      if (editActionRef.current) editActionRef.current(action);
      else if (!document.body.inert) api.send('app:nativeEdit', action);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offWeb();
      offFormat();
      offEdit();
    };
  }, [registry]);

  const sessionId = workspace?.sessionId;
  const buffers = useMemo(() => {
    if (!info || !sessionId) return null;
    const snapshot = async (buffer: Readonly<FileBuffer>) => {
      await api.invoke('history:recordLocalUnsaved', buffer.path, buffer.text, sessionId);
    };
    return createBufferStore({
      api,
      sessionId,
      autosaveDebounceMs: behavior('autosaveDebounceMs'),
      caseInsensitive: info.caseInsensitivePaths,
      beforeConflict: snapshot,
      beforeDiscard: snapshot,
    });
  }, [info, sessionId]);

  useEffect(() => buffers?.connect(), [buffers]);
  const exit = useWorkspaceExit(workspace, buffers);

  if (!info || !registry) return <div className="app-shell" />;
  return workspace && buffers ? (
    <ThemeContext.Provider value={theme}>
      <ViewBoundary key={workspace.sessionId} label="the workspace">
        <Workspace exit={exit} workspace={workspace} info={info} buffers={buffers} registry={registry} cycleTheme={cycleTheme} editActionRef={editActionRef} />
      </ViewBoundary>
    </ThemeContext.Provider>
  ) : (
    <Welcome
      open={() => void api.invoke('access:openWorkspaceDialog')}
      {...(info.selfSourceAvailable ? { selfEdit: () => void api.invoke('access:openSelfSource') } : {})}
    />
  );
}

function Workspace({ workspace, info, buffers, registry, cycleTheme, exit, editActionRef }: { exit: ReturnType<typeof useWorkspaceExit>; workspace: WorkspaceInfo; info: AppInfo; buffers: BufferStoreHandle; registry: CommandRegistry; cycleTheme(): void; editActionRef: { current: ((action: EditAction) => void) | null } }) {
  const [appendFiles, setAppendFiles] = useState<WsPath[] | null>(null);
  const [movePrompt, setMovePrompt] = useState<MovePromptState | null>(null);
  const [unsavedPrompt, setUnsavedPrompt] = useState<{ path: WsPath; command: LayoutCommand } | null>(null);
  const [bundlePrompt, setBundlePrompt] = useState<{ label: string; build(exclude: WsPath[], includeNeighbours?: boolean): Promise<Bundle> } | null>(null);
  const [layout, commitLayout] = useState<Layout | null>(null);
  // The rename itself must always be able to retarget its tab. User opens,
  // replacements and closes can wait for the first edit in the new buffer.
  const setLayout = useCallback<typeof commitLayout>((update) => {
    const moving = pendingPageEdits(workspace.id);
    if (moving) void moving.then((safe) => { if (safe) commitLayout(update); });
    else commitLayout(update);
  }, [workspace.id]);
  const latest = useRef(layout);
  latest.current = layout;
  const applyNow = useCallback((command: LayoutCommand) => setLayout((l) => (l ? applyLayout(l, command, newId) : l)), [setLayout]);
  const dispatch = useCallback(
    async (command: LayoutCommand) => {
      if (command.type === 'close') {
        const moving = pendingPageEdits(workspace.id);
        if (moving && !(await moving)) return;
      }
      if (command.type === 'close' && !buffers.isAutoSave() && latest.current) {
        const closingPane = findPane(latest.current, command.pane);
        const closingTab = closingPane?.tabs.find((t) => t.id === command.tab);
        if (closingTab?.content.type === 'file' && needsBuffer(closingTab.content.path, closingTab.content.view)) {
          const targetKey = wsPathKey(closingTab.content.path, info.caseInsensitivePaths);
          let tabHolds = 0;
          for (const p of panesOf(latest.current.root)) {
            for (const t of p.tabs) {
              if (t.content.type === 'file' && needsBuffer(t.content.path, t.content.view) && wsPathKey(t.content.path, info.caseInsensitivePaths) === targetKey) {
                tabHolds++;
              }
            }
          }
          if (tabHolds <= 1 && buffers.get(closingTab.content.path)?.state !== 'conflict' && buffers.hasUnsaved(closingTab.content.path)) {
            setUnsavedPrompt({ path: closingTab.content.path, command });
            return;
          }
        }
      }
      applyNow(command);
    },
    [buffers, info.caseInsensitivePaths, applyNow, workspace.id],
  );
  /** Only a tab the user opens takes focus; tabs restored at startup do not. */
  const [focusTab, setFocusTab] = useState<string | null>(null);
  /** Tabs restored from saved layout on startup stay quiet for media autoplay preferences. */
  const restoredTabs = useRef(new Set<string>());
  const focusEditor = useRef<() => void>(null);
  const waitTreeWork = useRef<() => Promise<boolean>>(null);
  const [treeFocused, setTreeFocused] = useState(false);
  const [previewPath, setPreviewPath] = useState<WsPath | null>(null);
  const clearPreview = useCallback(() => setPreviewPath(null), []);
  const trackFocus = (target: EventTarget) => {
    if (!(target instanceof Element) || target.closest('.app-shell__undo-group, .pane-more, .pane-tools, .palette, .move-prompt, .move-prompt__backdrop')) return;
    const inTree = !!target.closest('.file-tree');
    clearPreview();
    setTreeFocused(inTree);
    if (inTree) setFocusTab(null);
  };
  const sync = useSyncStatus(workspace.sessionId);
  function transfer(kind: SyncDirection) {
    void syncAction(workspace.sessionId, { kind }, buffers)
      .then(result => setNotice(syncSummary(result))).catch(error => setNotice(String(error)));
  }
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [taskPrompt, setTaskPrompt] = useState<TaskSource | null>(null);
  const [createdTask, setCreatedTask] = useState<{ task: LinkedTask; source: WsPath; excerpt: string; unsaved: boolean; operation: OperationSummary } | null>(null);
  const preferredBoard = useRef<WsPath | undefined>(undefined);
  const makeTask = useCallback((tab: Tab) => {
    const selection = taskSource(tab);
    if (selection) setTaskPrompt(selection);
    else setNotice('Select text in an editable note or Page first.');
  }, []);
  const [outsideMove, setOutsideMove] = useState<MovedOutside | null>(null);
  const [treeReady, setTreeReady] = useState(false);
  const engine = useContext(ThemeContext)!;
  const settings = useSyncExternalStore(engine.subscribe, engine.settings);
  const autoSave = settings?.autoSave !== false;
  const editorBytes = settings?.historyLimits ? settings.historyLimits.editorMiB * MiB : behavior('editorHistoryMaxBytes');
  useEffect(() => editorHistory(buffers).resize(editorBytes), [buffers, editorBytes]);
  const notebookMode = shellModeOf(settings) === 'notebook';
  const viewModes = settings?.viewModes ?? 'both';
  const toggleShellMode = useCallback(
    () => void engine.set({ shellMode: notebookMode ? 'workspace' : 'notebook' }),
    [engine, notebookMode],
  );

  // Sync save mode and user keymap overrides into the live buffer store and command registry.
  useEffect(() => {
    buffers.setAutoSave(autoSave);
  }, [buffers, autoSave]);

  useEffect(() => {
    registry.setKeymap?.(effectiveKeymap(behavior('keymap'), settings?.keymap ?? {}, info.platform === 'darwin'));
  }, [registry, settings?.keymap, info.platform]);
  /** The width while the sidebar's edge is dragged; settings get it when it is let go. */
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const sidebar = useRef<HTMLElement>(null);
  const [wideCollapsed, setWideCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const query = useMemo(() => window.matchMedia('(width < ' + baseToken('size', 'narrow-window') + ')'), []);
  const [narrow, setNarrow] = useState(query.matches);
  useEffect(() => {
    const update = () => {
      setNarrow(query.matches);
      setDrawerOpen(false);
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [query]);
  const collapsed = narrow ? !drawerOpen : wideCollapsed;
  const toggleLabel = collapsed ? 'Show sidebar' : 'Hide sidebar';
  const sidebarWidth = dragWidth ?? settings?.sidebarWidth ?? null;
  const startSidebarDrag = useCallback(
    (e: ReactPointerEvent) => {
      const el = sidebar.current;
      if (!el || e.button !== 0) return;
      e.preventDefault();
      const start = e.clientX;
      const base = el.getBoundingClientRect().width;
      let width: number | null = null;
      const move = (ev: PointerEvent) => {
        width = clampSidebarWidth(base + ev.clientX - start, window.innerWidth, behavior('sidebarWidthRange'), behavior('minPaneSizePx'));
        setDragWidth(width);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        document.body.classList.remove('is-resizing-sidebar');
        if (width === null) return;
        void engine.set({ sidebarWidth: width }).finally(() => setDragWidth(null));
      };
      document.body.classList.add('is-resizing-sidebar');
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [engine],
  );

  const unsavedUnder = useCallback((path: WsPath) =>
    buffers.unsavedPaths().filter(p => wsIsWithin(p, path, info.caseInsensitivePaths)), [buffers, info]);
  const tree = useMemo<FileTreeHandle>(
    () =>
      createFileTree({
        api,
        workspaceId: workspace.id,
        caseInsensitive: info.caseInsensitivePaths,
        async beforeTrash(path) {
          if (buffers.isAutoSave()) await Promise.all(unsavedUnder(path).map(p => buffers.save(p)));
          if (!unsavedUnder(path).length) return true;
          setNotice('Save or resolve unsaved changes before moving this item to Trash.');
          return false;
        },
        // Closing clean tabs is driven by the tree. Reading a missing file as
        // an external edit would leave a spurious conflict blocking Undo.
        afterTrash: paths => paths.forEach(path => {
          editorHistory(buffers).invalidate(path, info.caseInsensitivePaths, true);
          if (buffers.hasUnsaved(path)) void buffers.refresh(path);
        }),
        // Undo keeps a copy only of ordinary files and folders up to a size limit; past it, ask.
        confirmTrashWithoutUndo: async (path, reason) =>
          window.confirm(`${reason} Move “${wsBasename(path)}” to the system Trash anyway? Recent Operations won't be able to undo it, but you can still restore it from the system Trash.`),
        // VISION Clarification 7: show what a move rewrites before it runs, unless the workspace says always.
        async confirmMove(from, to) {
          const image = fileKindOf(from) === 'image';
          if (image && buffers.isAutoSave()) await buffers.flushAll();
          else if (buffers.isAutoSave()) await Promise.all(unsavedUnder(from).map(p => buffers.save(p)));
          if (unsavedUnder(from).length) {
            setNotice('Save or resolve unsaved changes before moving or renaming this item.');
            return null;
          }
          const skip = buffers.unsavedPaths();
          const plan = await api.invoke('refs:planMove', from, to, skip);
          const update: MoveOptions = { rewriteReferences: true, skip };
          if (image && !plan.listedOnly.length && plan.skipped.every((s) =>
            s.reason === 'unsavedEdits' && buffers.get(s.path)?.state === 'dirty')) return update;
          if (!plan.rewrites.length && !plan.listedOnly.length && !plan.skipped.length) return update;
          if ((await api.invoke('appState:get', workspace.id, AUTO_UPDATE_LINKS_KEY)) === true) return update;
          return new Promise<MoveOptions | null>((resolve) => setMovePrompt({ from, to, plan, skip, resolve }));
        },
        // Tabs follow the moved file; rewritten files the watcher never reports are refreshed (the moved file comes first).
        afterMove: (from, to, rewritten) => {
          editorHistory(buffers).invalidate(from, info.caseInsensitivePaths, true);
          editorHistory(buffers).invalidate(to, info.caseInsensitivePaths);
          commitLayout((l) => (l ? applyLayout(l, { type: 'retarget', from, to }, newId) : l));
          readingPlaces(workspace.id).followMove(from, to, info.caseInsensitivePaths);
          rewritten.forEach((path) => void buffers.refresh(path));
          if (fileKindOf(from) === 'image' && buffers.unsavedPaths().length) {
            void import('./image-drafts').then(({ updateImageDrafts }) =>
              updateImageDrafts(buffers, from, to, info.caseInsensitivePaths));
          }
        },
        onMoveRefreshError: (to) => setNotice(`Moved to ${to}. Could not refresh the file list.`),
      }),
    [workspace.id, info, buffers, unsavedUnder],
  );
  const places = readingPlaces(workspace.id);
  const fileTab = useCallback((path: WsPath, view?: ViewMode): TabContent => ({
    type: 'file', path, view: view ?? places.defaultView(path) ?? preferredView(path, engine.settings()?.defaultViews),
  }), [engine, places]);
  const treeSort = settings?.treeSort ?? 'name';
  useEffect(() => tree.setSort(treeSort), [tree, treeSort]);
  const fatigue = useMemo(
    () =>
      createConflictFatigue({
        count: behavior('conflictFatigueCount'),
        windowMs: behavior('conflictFatigueWindowMs'),
        quietMs: behavior('conflictQuietMs'),
        caseInsensitive: info.caseInsensitivePaths,
      }),
    [info],
  );

  /** Terminal tabs' shells and screens (Phase 7). */
  const terminals = useMemo(() => createTerminalSessions(api), []);

  /* ------------------------------------------------- restore and first paint */
  /** Restored tabs still to paint; when the last one has, the background pass may start (`coldStart`). */
  const firstPaint = useMemo(() => {
    let resolve = () => {};
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve, pending: null as Set<string> | null };
  }, []);
  const painted = useCallback(
    (tab: Tab) => {
      const pending = firstPaint.pending;
      if (!pending?.delete(tab.id)) return;
      if (pending.size === 0) {
        performance.mark('pane:ready');
        firstPaint.resolve();
      }
    },
    [firstPaint],
  );

  useEffect(() => {
    const stop = tree.connect();
    // The session, its active tabs' buffers, and their view chunks load alongside the tree instead of after it.
    const restored = Promise.all([api.invoke('appState:get', workspace.id, LAYOUT_KEY), api.invoke('appState:get', workspace.id, LAST_PATH_KEY), places.ready()]).then(([saved, last]) => {
      let l = restoreLayout(saved, (path, view) => {
        const rule = viewRuleFor(path);
        return places.defaultView(path) ?? (rule.allowed.includes(view) ? view : rule.default);
      });
      if (!l) {
        l = emptyLayout(newId);
        if (typeof last === 'string') l = applyLayout(l, { type: 'open', content: fileTab(last as WsPath) }, newId);
      }
      const active = panesOf(l.root)
        .map(activeTab)
        .filter((t): t is Tab => t?.content.type === 'file');
      firstPaint.pending = new Set(active.filter((t) => t.content.type === 'file' && needsBuffer(t.content.path, t.content.view)).map((t) => t.id));
      for (const { content } of active) {
        if (content.type !== 'file') continue;
        const { view } = content;
        // Preload is speculative. The mounted pane owns the error UI and
        // releases firstPaint even if the editor cannot start.
        void preloadView(view).then(() => {
          if (view !== 'board') performance.mark(view === 'rich' ? 'rich:loaded' : view === 'markdown' ? 'markdown:loaded' : 'monaco:loaded');
        }, () => {});
      }
      // A restored terminal tab waits for Start: no shell runs until asked for (Phase 7 decision 5).
      restoredTabs.current = new Set(panesOf(l.root).flatMap((p) => p.tabs.map((t) => t.id)));
      terminals.markRestored(panesOf(l.root).flatMap((p) => p.tabs.flatMap((t) => (t.content.type === 'terminal' ? [t.content.id] : []))));
      commitLayout(l);
      if (firstPaint.pending.size === 0) firstPaint.resolve();
      performance.mark('restore:read');
      return l;
    });
    void tree.load().then(async () => {
      setTreeReady(true);
      performance.mark('tree:ready');
      const l = await restored;
      const tab = activeTab(findPane(l, l.activePane));
      if (tab?.content.type === 'file' && tree.kindOf(tab.content.path) === 'file') tree.reveal(tab.content.path);
      await firstPaint.promise;
      // Main holds the open-time background pass until the first frame is on screen (`coldStart`).
      requestAnimationFrame(() => api.send('app:workspaceShown', workspace.id));
    });
    return stop;
  }, [tree, workspace.id, firstPaint, terminals, fileTab, places]);

  // The session is saved on every change (a divider drag changes it once, on release).
  useEffect(() => {
    if (layout) void api.invoke('appState:set', workspace.id, LAYOUT_KEY, layout);
  }, [layout, workspace.id]);

  const bufferReady = useTabHolds(buffers, layout);

  /* Terminal tabs (Phase 7): a closed tab's shell dies with it (decision 4). */
  useEffect(() => terminals.connect(), [terminals]);
  useEffect(() => {
    if (!layout) return;
    const ids = new Set<string>();
    const tabs = new Set<string>();
    for (const pane of panesOf(layout.root)) for (const tab of pane.tabs) {
      if (tab.content.type === 'terminal') ids.add(tab.content.id);
      tabs.add(tab.id);
    }
    terminals.retain(ids);
    editorHistory(buffers).retainTabs(tabs);
  }, [layout, terminals, buffers]);

  // Every conflict counts toward fatigue; buffer-store has already recorded the unsaved text.
  useEffect(() => {
    const off = buffers.subscribe('*', (event) => event.type === 'conflict' && fatigue.onConflict(event.path));
    return () => {
      off();
      fatigue.dispose();
    };
  }, [buffers, fatigue]);

  // Tabs on files that are gone close, unless their buffer holds unsaved text (its conflict bar is the way out).
  const rows = useSyncExternalStore(tree.subscribe, tree.rows);
  useEffect(() => {
    if (!treeReady || !layout) return;
    const gone = new Set<WsPath>();
    for (const pane of panesOf(layout.root)) {
      for (const tab of pane.tabs) {
        if (tab.content.type !== 'file' || tree.has(tab.content.path)) continue;
        const b = buffers.get(tab.content.path);
        if (!b || b.state === 'clean' || b.state === 'readOnly') gone.add(tab.content.path);
      }
    }
    if (gone.size) dispatch({ type: 'closePaths', paths: [...gone] });
  }, [rows, layout, tree, treeReady, buffers, dispatch]);
  // A buffer closed on a file that is gone (Accept Disk on a deleted file): its tabs go with it.
  useEffect(
    () => buffers.subscribe('*', (e) => e.type === 'closed' && !tree.has(e.path) && dispatch({ type: 'closePaths', paths: [e.path] })),
    [buffers, tree, dispatch],
  );

  /* ------------------------------------------------------------- opening */
  const [renameRequest, setRenameRequest] = useState<{ path: WsPath; token: number } | null>(null);
  const [selectRequest, setSelectRequest] = useState<{ path: WsPath; token: number } | null>(null);
  const [draftReview, setDraftReview] = useState<WsPath | null>(null);
  const openContent = useCallback(
    (content: TabContent, pane?: string, focus = true, closeDrawer = true) => {
      if (closeDrawer) setDrawerOpen(false);
      setDraftReview(null);
      setLayout((l) => {
        if (!l) return l;
        const next = applyLayout(l, { type: 'open', content, ...(pane ? { pane } : {}) }, newId);
        setFocusTab(focus ? (activeTab(findPane(next, next.activePane))?.id ?? null) : null);
        return next;
      });
    },
    [setLayout],
  );
  const openFile = useCallback((path: WsPath, view?: ViewMode) => openContent(fileTab(path, view)), [openContent, fileTab]);
  const openTask = (task: LinkedTask) => {
    setTaskPrompt(null);
    requestReveal(task.board, { line: task.line, text: task.raw, ranges: [] });
    openFile(task.board, 'kanban');
  };

  /*
   * The tree (Phase 3 decision 1): a click puts the file in the active tab, a double-click gives it a tab of its own.
   * A double-click's first click has already replaced the active tab, so the double-click puts that tab back first.
   */
  const lastReplace = useRef<{ path: WsPath; pane: string; tab: string; previous: TabContent; at: number } | null>(null);
  const openInPlace = useCallback(
    (path: WsPath, view?: ViewMode, focus = true, closeDrawer = true) => {
      if (closeDrawer) setDrawerOpen(false);
      const l = latest.current;
      const content = fileTab(path, view);
      const pane = l ? findPane(l, l.activePane) : undefined;
      const tab = activeTab(pane);
      const matchesTab = (candidate: TabContent) => (view ? sameContent(candidate, content) : candidate.type === 'file' && candidate.path === path);
      if (tab && matchesTab(tab.content)) {
        if (focus) focusEditor.current?.();
        return;
      }
      const existing = pane?.tabs.find((t) => matchesTab(t.content));
      if (pane && existing) {
        lastReplace.current = null;
        setDraftReview(null);
        setLayout((cur) => (cur ? applyLayout(cur, { type: 'activate', pane: pane.id, tab: existing.id }, newId) : cur));
        setFocusTab(focus ? existing.id : null);
        return;
      }
      // A terminal is never replaced (its shell would die), a dirty file in Manual Save stays open, and a file already open in the pane is focused.
      const dirtyInManual = !buffers.isAutoSave() && tab?.content.type === 'file' && buffers.hasUnsaved(tab.content.path);
      if (!pane || !tab || tab.content.type === 'terminal' || dirtyInManual) {
        lastReplace.current = null;
        openContent(content, undefined, focus, closeDrawer);
        return;
      }
      const fresh: Tab = { id: newId(), content };
      lastReplace.current = { path, pane: pane.id, tab: fresh.id, previous: tab.content, at: performance.now() };
      setLayout((cur) => {
        if (!cur) return cur;
        const currentPane = findPane(cur, pane.id);
        if (currentPane?.tabs.some((t) => t.id === tab.id)) {
          return applyLayout(cur, { type: 'replace', pane: pane.id, tab: tab.id, with: fresh }, newId);
        }
        return applyLayout(cur, { type: 'open', pane: pane.id, content }, newId);
      });
      setFocusTab(focus ? fresh.id : null);
    },
    [openContent, buffers, setLayout, fileTab],
  );
  const openInNewTab = useCallback(
    (path: WsPath) => {
      const recent = lastReplace.current;
      lastReplace.current = null;
      const last = recent && performance.now() - recent.at < behavior('treeDoubleClickMs') ? recent : null;
      if (last?.path === path) {
        const back: Tab = { id: newId(), content: last.previous };
        setLayout((cur) => (cur ? applyLayout(cur, { type: 'replace', pane: last.pane, tab: last.tab, with: back }, newId) : cur));
      }
      openContent(fileTab(path), last?.path === path ? last.pane : undefined);
    },
    [openContent, setLayout, fileTab],
  );

  const onDropPath = useCallback(
    (pane: string, path: WsPath, edge: SplitEdge | null) => {
      if (tree.kindOf(path) !== 'file') return;
      if (!edge) return openContent(fileTab(path), pane);
      setLayout((l) => {
        if (!l) return l;
        const next = applyLayout(l, { type: 'split', pane, edge, content: fileTab(path) }, newId);
        setFocusTab(activeTab(findPane(next, next.activePane))?.id ?? null);
        return next;
      });
    },
    [tree, openContent, setLayout, fileTab],
  );

  const importDrop = useMemo(() => createDropHandler(tree, workspace.sessionId, setNotice), [tree, workspace.sessionId]);

  /** What a board knows about files comes from the tree, which the watcher keeps live. */
  const boardFiles = useMemo<WhiteboardFiles>(() => ({ importImages: importDrop, stat: (p) => tree.stat(p), subscribe: (l) => tree.subscribe(l), files: () => tree.files() }), [tree, importDrop]);

  /** Extract to Note File: the note is written, then the tree learns of it before the card points at it. */
  const createNote = useCallback(
    async (path: WsPath, text: string) => {
      const result = await api.invoke('fs:createFile', path, text);
      if (result.ok) await tree.refresh();
      return result.ok;
    },
    [tree],
  );

  /** Inline title rename (Notebook Page): flushes unsaved edits first, then renames via tree/operation-stack so tabs and links follow. */
  const renameFile = useCallback(
    async (path: WsPath, newName: string) => {
      const trimmed = newName.trim().replace(/\.+$/, '');
      if (!trimmed || !isSafeFileName(trimmed)) {
        setNotice('Invalid page name: avoid \\ / : * ? " < > |, reserved names, or trailing dots.');
        return false;
      }
      if (trimmed === wsBasename(path)) return true;
      try {
        await buffers.save(path);
        if (buffers.hasUnsaved(path)) {
          setNotice('Resolve unsaved changes before renaming this file.');
          return false;
        }
        return await tree.run({ type: 'rename', path, newName: trimmed });
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [buffers, tree],
  );

  const editDocument = useCallback(async (path: WsPath, choice: 'copy' | 'backup') => {
    const buffer = buffers.get(path);
    if (buffer?.readOnlyReason !== 'original') return;
    const taken = (candidate: WsPath) => tree.has(candidate);
    const original = wsJoin(wsDirname(path), wsBasename(path).replace(/\.(docx|rtf)$/i, ' original.$1'));
    const target = choice === 'copy' ? wsDuplicateName(path, taken) : taken(original) ? wsDuplicateName(original, taken) : original;
    try {
      const result = choice === 'copy'
        ? await api.invoke('fs:createFile', target, buffer.text)
        : await api.invoke('fs:backUpDocument', path, target, buffer.diskMtimeMs, workspace.sessionId);
      await tree.refresh();
      if (!buffers.get(path)) return;
      if (!result.ok) {
        if (result.reason === 'conflict') await buffers.refresh(path);
        setNotice(result.reason === 'conflict' ? 'The original changed. Review it before editing.' : result.message ?? `Could not create ${target}.`);
        return;
      }
      if (choice === 'copy') {
        tree.reveal(target);
        openFile(target);
      } else {
        await buffers.refresh(path);
        setConfirmation(`Original backed up as ${target}.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, [buffers, tree, openFile, workspace.sessionId]);

  /** Copy Context Bundle (Phase 6 decisions 8–11): unsaved buffer text goes in, marked, so the bundle matches the screen. */
  const bundle = useCallback(
    (scope: BundleScope) => {
      const label = scope.kind === 'board' ? `${scope.nodeIds.length} ${scope.nodeIds.length === 1 ? 'card' : 'cards'} on ${wsBasename(scope.path)}` : scope.kind === 'folder' ? scope.path || workspace.label : scope.paths.map(wsBasename).join(', ');
      const unsaved: Record<string, string> = Object.create(null);
      for (const p of buffers.unsavedPaths()) {
        const b = buffers.get(p);
        if (b) unsaved[p] = b.text;
      }
      setBundlePrompt({
        label,
        build: (exclude, includeNeighbours = true) => api.invoke('bundle:build', { scope, unsaved, exclude, includeNeighbours }, workspace.sessionId),
      });
    },
    [buffers, workspace.label, workspace.sessionId],
  );

  const [llmConfig, setLlmConfig] = useState<LlmConfig | null>(null);
  const llmConfigRef = useRef<LlmConfig | null>(null);
  llmConfigRef.current = llmConfig;
  const [llmJob, setLlmJob] = useState<{ requestId: string; taskName: string; model: string } | null>(null);
  const [llmDone, setLlmDone] = useState<LlmDoneState | null>(null);
  const [llmError, setLlmError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api.invoke('llm:getConfig').then((cfg) => live && setLlmConfig(cfg)).catch(() => {});
    const off = api.on('llm:changed', (cfg) => live && setLlmConfig(cfg));
    return () => {
      live = false;
      off();
    };
  }, []);

  const openLlmSettings = useCallback(() => {
    setSettingsPage('ai');
    openContent({ type: 'settings' });
  }, [openContent]);

  const runLlmTask = useCallback(
    (inv: LlmTaskInvocation) => {
      const cfg = llmConfigRef.current;
      const task = cfg?.tasks.find((t) => t.id === inv.taskId);
      if (!cfg || !task) {
        setLlmError('AI task configuration is still loading. Open Settings → AI to check your tasks.');
        return;
      }
      const model = (task.model?.trim() || cfg.model.trim());
      if (!model) {
        setLlmError('No LLM model configured yet. Open Settings → AI to connect Ollama or another API.');
        return;
      }
      const requestId = newId();
      setLlmError(null);
      setLlmDone(null);
      setLlmJob({ requestId, taskName: task.name, model });
      void executeLlmInvocation(requestId, task, inv, {
        buffers,
        svgDir: cfg.svgDir,
        treeHas: (p) => tree.has(p),
        refreshTree: () => tree.refresh(),
      })
        .then((res) => {
          setLlmJob((cur) => (cur?.requestId === requestId ? null : cur));
          if (res.ok) {
            setLlmDone(res.done);
          } else if (!res.cancelled) {
            setLlmError(res.error);
          }
        })
        .catch((err: unknown) => {
          setLlmJob((cur) => (cur?.requestId === requestId ? null : cur));
          setLlmError(err instanceof Error ? err.message : String(err));
        });
    },
    [buffers, tree],
  );

  const runLlmTaskOnActive = useCallback(
    (taskId: string) => {
      const l = latest.current;
      const pane = l ? findPane(l, l.activePane) : undefined;
      const tab = pane ? activeTab(pane) : undefined;
      if (!tab || tab.content.type !== 'file') {
        setLlmError('Open a Markdown note or article first to run an AI task.');
        return;
      }
      const path = tab.content.path;
      // Tasks write Markdown, frontmatter and image links: only into notes shown as notes.
      if (fileKindOf(path) !== 'note' || !['markdown', 'rich', 'article'].includes(tab.content.view)) {
        setLlmError(`AI tasks work on Markdown notes. ${wsBasename(path)} is not one.`);
        return;
      }
      const buf = buffers.get(path);
      if (!buf || buf.state === 'readOnly') {
        setLlmError(`Cannot run AI tasks on ${wsBasename(path)}.`);
        return;
      }
      const task = llmConfigRef.current?.tasks.find((t) => t.id === taskId);
      if (!task) return;
      const text = buf.text;
      const title = readNote(text, path).title;
      if (tab.content.view === 'article' && pane) dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view: 'markdown' });
      const snap = llmSource(tab.id, path);
      if (snap) {
        const target = snap.sectionHeading
          ? ({ kind: 'section', sectionHeading: snap.sectionHeading } as const)
          : ({ kind: 'lead' } as const);
        runLlmTask({
          path,
          taskId,
          target,
          targetLabel: snap.sectionHeading ? `section "${snap.sectionHeading}"` : wsBasename(path),
          selectionRange: { from: snap.from, to: snap.to },
          sourceText: text,
          context: {
            title,
            part: snap.selection ? 'selection' : snap.sectionHeading ? 'section' : 'document',
            ...(snap.sectionHeading ? { section: snap.sectionHeading } : {}),
            text: task.kind === 'frontmatter' ? text.slice(0, 6000) : snap.snippet || text.slice(0, 4000),
            ...(snap.selection ? { selection: snap.selection } : {}),
          },
        });
        return;
      }
      const isSvg = task.kind === 'svg-icon' || task.kind === 'svg-cycle';
      const target = isSvg && tab.content.view === 'article' ? ({ kind: 'infobox' } as const) : ({ kind: 'lead' } as const);
      const selection = window.getSelection()?.toString().trim() || undefined;
      runLlmTask({
        path,
        taskId,
        target,
        targetLabel: target.kind === 'infobox' ? 'Article infobox' : wsBasename(path),
        context: {
          title,
          part: target.kind,
          text: text.slice(0, 6000),
          ...(selection ? { selection } : {}),
        },
      });
    },
    [buffers, dispatch, runLlmTask],
  );

  useEffect(() => api.on('app:llmTask', (taskId) => runLlmTaskOnActive(taskId)), [runLlmTaskOnActive]);

  const undoLlmDone = useCallback(async () => {
    if (!llmDone) return;
    const item = llmDone;
    setLlmDone(null);
    const kept: string[] = [];
    // Take out only the task's own edit; anything typed since stays.
    const buffer = buffers.get(item.path);
    if (buffer) {
      const reverted = revertLlmEdit(item.beforeText, item.afterText, buffer.text);
      if (reverted === null) kept.push(`the edit in ${wsBasename(item.path)} (it was changed since)`);
      else if (reverted !== buffer.text) buffers.edit(item.path, reverted, 'user');
    }
    // Trash a generated file only while it still holds exactly what the task wrote.
    let trashed = false;
    for (const { path, text } of item.createdFiles) {
      const read = await api.invoke('fs:readText', path).catch(() => null);
      if (!read?.ok || read.content.text !== text) {
        if (read?.ok || read?.reason !== 'notFound') kept.push(wsBasename(path));
        continue;
      }
      if ((await api.invoke('fs:trash', path).catch(() => null))?.ok) trashed = true;
      else kept.push(wsBasename(path));
    }
    if (trashed) await tree.refresh();
    if (kept.length) setLlmError(`Undid the AI task except ${kept.join(', ')}. Undo those by hand if needed.`);
    else setConfirmation('Undid AI task.');
  }, [llmDone, buffers, tree]);

  const services = useMemo<ViewServices>(() => {
    const s: ViewServices = {
      buffers,
      workspaceId: workspace.id,
      files: boardFiles,
      open: openFile,
      createNote,
      renameFile,
      renderCardEditor: (path) => <CardEditor path={path} services={s} />,
      renderTextEditor: (props) => <TextCardEditor {...props} services={s} />,
      registerCommands: (commands) => registry.register(commands),
      bundle,
      recordUnsaved: async (path, text) => {
        await api.invoke('history:recordLocalUnsaved', path, text, workspace.sessionId);
      },
      runLlmTask,
      openLlmSettings,
    };
    return s;
  }, [buffers, workspace.id, workspace.sessionId, boardFiles, openFile, createNote, renameFile, registry, bundle, runLlmTask, openLlmSettings]);

  const activePaneNode = layout ? findPane(layout, layout.activePane) : undefined;
  const current = activePaneNode ? activeTab(activePaneNode) : undefined;
  const activePath = current && (current.content.type === 'file' || current.content.type === 'history') ? current.content.path : null;
  useEffect(() => {
    api.send('agents:active', workspace.sessionId, activePath);
  }, [workspace.sessionId, activePath]);
  useEffect(() => api.on('agents:check', (id, request, paths) => {
    if (id === workspace.sessionId) api.send('agents:checked', id, request, paths.every((path) => !buffers.hasUnsaved(path)));
  }), [workspace.sessionId, buffers]);
  useEffect(() => api.on('agents:saved', (id, path, created) => {
    if (id !== workspace.sessionId) return;
    setNotice(`Agent ${created ? 'created' : 'updated'} ${path}`);
    void Promise.all([buffers.refresh(path), created && tree.refresh()])
      .catch(() => setNotice(`Saved ${path}. Reopen the workspace to refresh it.`));
  }), [workspace.sessionId, tree, buffers]);
  useEffect(() => api.on('web:fileWritten', (path, created) => {
    void Promise.all([buffers.refresh(path), created && tree.refresh()]).catch(() => {});
  }), [tree, buffers]);
  const [section, setSection] = useState('' as WsPath);
  const parentDir = notebookMode ? section : activePath ? wsDirname(activePath) : ('' as WsPath);
  const destination = parentDir || workspace.label;

  const [naming, setNaming] = useState<{ parent: WsPath; note: boolean; article?: boolean } | null>(null);
  const createDocument = useCallback(async (parent: WsPath, kind: 'file' | 'md' | 'article' | 'page' | 'canvas' | 'kanban') => {
    if (kind === 'file' || kind === 'md' || kind === 'article') {
      setNaming({ parent, note: kind !== 'file', article: kind === 'article' });
      return;
    }
    const wanted = wsJoin(parent, 'Untitled.' + kind);
    const path = tree.has(wanted) ? wsDuplicateName(wanted, (c) => tree.has(c)) : wanted;
    const initial = kind === 'kanban' ? EMPTY_KANBAN : EMPTY_BOARD;
    try {
      const result = await api.invoke('fs:createFile', path, initial);
      if (!result.ok) {
        setNotice('Could not create ' + path + '. ' + (result.reason === 'conflict' ? 'File changed.' : result.message ?? result.reason));
        return;
      }
      await tree.refresh();
      tree.reveal(path);
      if (kind === 'canvas') {
        openContent(fileTab(path, 'board'), undefined, false);
        setRenameRequest((cur) => ({ path, token: (cur?.token ?? 0) + 1 }));
      } else {
        requestTitleFocus(path);
        openInPlace(path, viewRuleFor(path).default);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }, [tree, openContent, openInPlace, fileTab]);
  const creationItems = (dir: WsPath) => [
    { label: 'New Note', run: () => void createDocument(dir, 'md') },
    { label: 'New Article', run: () => void createDocument(dir, 'article') },
    { label: 'New Page', run: () => void createDocument(dir, 'page') },
    { label: 'New Board', run: () => void createDocument(dir, 'canvas') },
    { label: 'New Kanban Board', run: () => void createDocument(dir, 'kanban') },
    { label: 'New File', run: () => void createDocument(dir, 'file') },
  ];
  const locationItems = (dir: WsPath) => {
    const launch = (target: 'terminal' | 'files') => {
      void api.invoke('access:openFolder', dir, target, workspace.sessionId).catch((error: unknown) => setNotice(String(error)));
    };
    return [
      { label: 'Open in Terminal', run: () => launch('terminal') },
      { label: info.platform === 'darwin' ? 'Open in Finder' : info.platform === 'win32' ? 'Open in File Explorer' : 'Open in File Manager', run: () => launch('files') },
    ];
  };
  const newBoard = useCallback((dir: WsPath) => createDocument(dir, 'canvas'), [createDocument]);
  const newPage = useCallback((dir: WsPath) => createDocument(dir, 'page'), [createDocument]);
  const newKanban = useCallback((dir: WsPath) => createDocument(dir, 'kanban'), [createDocument]);

  /** Restore is an operation: Recent Operations can undo it. The watcher never reports it, so refresh by hand. */
  const restore = useCallback(
    async (path: WsPath, hash: string) => {
      setNotice(null);
      const result = await api.invoke('ops:restore', path, hash);
      if (!result.ok) {
        setNotice(`Restore failed: ${result.message ?? result.reason}`);
        return;
      }
      await tree.refresh();
      await buffers.refresh(path);
      tree.reveal(path);
      openFile(path);
    },
    [tree, buffers, openFile],
  );

  /** After an undo: retarget moved tabs back, refresh the tree, and refresh touched buffers. */
  const undone = useCallback(
    async (op: OperationSummary) => {
      setCreatedTask((current) => current?.operation.id === op.id ? null : current);
      if (op.kind === 'move' && op.from && op.touched[0]) {
        await tree.followMove(op.touched[0], op.from);
      } else {
        await tree.refresh();
        if (op.kind === 'trash' && op.touched[0]) {
          tree.reveal(op.touched[0]);
          setSelectRequest((cur) => ({ path: op.touched[0]!, token: (cur?.token ?? 0) + 1 }));
        }
      }
      const moved = op.kind === 'move' ? op.touched[0] : undefined;
      for (const path of op.touched) {
        const target = op.kind === 'move' && op.from && moved && wsIsWithin(path, moved, info.caseInsensitivePaths)
          ? (op.from + path.slice(moved.length)) as WsPath
          : path;
        await buffers.refresh(target);
      }
    },
    [tree, buffers, info],
  );

  /** After a redo: retarget moved tabs forward, refresh the tree, and refresh touched buffers. */
  const redone = useCallback(
    async (op: OperationSummary) => {
      if (op.kind === 'move' && op.from && op.touched[0]) {
        await tree.followMove(op.from, op.touched[0]);
      } else await tree.refresh();
      for (const path of op.touched) {
        if (op.kind === 'trash') editorHistory(buffers).invalidate(path, info.caseInsensitivePaths, true);
        if (op.kind !== 'trash' || buffers.hasUnsaved(path)) await buffers.refresh(path);
      }
    },
    [tree, buffers, info],
  );

  const allowOperation = useCallback((op: OperationSummary) => {
    if (op.kind === 'trash' || op.kind === 'move') {
      const moved = op.kind === 'move' ? op.touched[0] : undefined;
      const targets = op.touched.map((path) =>
        op.undone && op.from && moved && wsIsWithin(path, moved, info.caseInsensitivePaths)
          ? (op.from + path.slice(moved.length)) as WsPath
          : path,
      );
      if (targets.some((path) => unsavedUnder(path).length > 0)) {
        setNotice('Save or resolve unsaved changes before undoing or redoing this file change.');
        return false;
      }
    }
    if (op.kind !== 'addTask' || !op.touched.some((path) => buffers.hasUnsaved(path))) return true;
    setNotice('The board has unsaved changes. Review them before undoing or redoing this task.');
    return false;
  }, [buffers, info.caseInsensitivePaths, unsavedUnder]);

  const { operations, actions } = useTreeHistory(allowOperation, undone, redone, setNotice);
  const queuedTreeActions = useMemo(() => {
    const run = (action: EditAction) => {
      const wait = waitTreeWork.current;
      const go = () => (action === 'undo' ? actions.undo() : actions.redo());
      if (!wait) return go();
      void wait().then((ok) => { if (ok) go(); });
    };
    return {
      undoLabel: actions.undoLabel,
      redoLabel: actions.redoLabel,
      undo: () => run('undo'),
      redo: () => run('redo'),
    };
  }, [actions]);
  // A tree preview keeps arrow-key focus in the tree. Route edits to the
  // displayed editable file until another tree interaction takes ownership.
  const currentUndo = useUndoRedo(current?.content.type === 'file' ? current.id : undefined);
  const editableTab = current?.content.type === 'file' && currentUndo.available ? current.id : undefined;
  const previewTab = treeFocused && editableTab && activePath === previewPath ? editableTab : undefined;
  const treeHistory = treeFocused && !previewTab && !notebookMode && !collapsed && !layout?.zen ? queuedTreeActions : undefined;

  // Switching tabs leaves keyboard focus on the tab strip. Each editor
  // handles shortcuts itself when focus is inside the view.
  useEffect(() => {
    if (!treeHistory && !editableTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.body.inert || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      const lower = e.key.toLowerCase();
      if (lower !== 'z' && lower !== 'y') return;
      const target = e.target;
      if (target instanceof Element) {
        if (target.closest('.file-tree__scroll, dialog[open]')) return;
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
        if (target instanceof HTMLElement && target.isContentEditable) return;
      }
      const controller = treeHistory ?? (target instanceof Element && target.closest('.pane.is-active .pane__tab.is-active') ? getUndoRedo(editableTab) : undefined);
      if (!controller) return;
      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        controller.undo();
      } else if ((lower === 'z' && e.shiftKey) || (e.ctrlKey && !e.metaKey && !e.shiftKey && lower === 'y')) {
        e.preventDefault();
        e.stopPropagation();
        controller.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [treeHistory, editableTab]);

  // Route macOS native Edit -> Undo / Redo to the tree, editor, card editor, or native input.
  useEffect(() => {
    editActionRef.current = (action) => {
      if (document.body.inert) return;
      const active = document.activeElement;
      if (active instanceof Element) {
        const nativeInput =
          active instanceof HTMLInputElement ||
          (active instanceof HTMLTextAreaElement && !active.closest('.monaco-editor')) ||
          // A Live Web page or embedded frame: Chromium sends native Undo to the focused frame.
          active instanceof HTMLIFrameElement ||
          Boolean(active.closest('dialog[open]'));
        if (nativeInput) {
          api.send('app:nativeEdit', action);
          return;
        }
        if (active.closest('.whiteboard, .nb-page')) {
          if (active.closest('.monaco-editor') && dispatchFocusedEdit(action)) return;
          if (active.closest('.cm-editor, .ProseMirror')) {
            api.send('app:nativeEdit', action);
            return;
          }
        }
      }
      if (treeHistory) {
        if (action === 'undo') treeHistory.undo();
        else treeHistory.redo();
        return;
      }
      if (active instanceof Element && active.closest('.monaco-editor') && dispatchFocusedEdit(action)) return;
      const l = latest.current;
      const tab = activeTab(l ? findPane(l, l.activePane) : undefined);
      // Native Chromium undo can still target a previously focused editor.
      if (tab?.content.type === 'file' && isLook(tab.content.view)) return;
      const controller = tab ? getUndoRedo(tab.id) : undefined;
      if (controller) {
        if (action === 'undo') controller.undo();
        else controller.redo();
        return;
      }
      api.send('app:nativeEdit', action);
    };
    return () => { editActionRef.current = null; };
  }, [editActionRef, treeHistory]);

  // A move made outside the app had its references rewritten in main: show it with Undo.
  useEffect(
    () =>
      api.on('refs:movedOutside', (moved) => {
        setOutsideMove(moved);
        void tree.refresh();
        for (const path of moved.operation.touched) void buffers.refresh(path);
      }),
    [tree, buffers],
  );

  const undoOutsideMove = useCallback(async () => {
    const moved = outsideMove;
    setOutsideMove(null);
    if (!moved) return;
    const result = await api.invoke('ops:undo', moved.operation.id, false);
    if (result.ok) await undone(moved.operation);
    else setNotice(result.reason === 'changedSince' ? 'Those files changed since; undo it from Recent Operations to see which.' : `Undo failed: ${result.reason}`);
  }, [outsideMove, undone]);

  const repair = useCallback(
    async (source: WsPath, raw: string, target: WsPath) => {
      setNotice(null);
      const result = await api.invoke('ops:repairReference', source, raw, target);
      if (result.ok) await buffers.refresh(source);
      else setNotice(`Could not repair ${source}: ${result.message ?? result.reason}`);
    },
    [buffers],
  );

  /* ------------------------------------------------------------ commands */
  const [palette, setPalette] = useState<PaletteMode | null>(null);
  useEffect(() => {
    const active = () => {
      const l = latest.current;
      const pane = l ? findPane(l, l.activePane) : undefined;
      return { l, pane, tab: activeTab(pane) };
    };
    const stepTab = (by: number) => {
      const { pane, tab } = active();
      if (!pane || !tab) return;
      const i = pane.tabs.findIndex((t) => t.id === tab.id);
      const next = pane.tabs[(i + by + pane.tabs.length) % pane.tabs.length]!;
      dispatch({ type: 'activate', pane: pane.id, tab: next.id });
    };
    const split = (edge: SplitEdge) => {
      const { pane } = active();
      if (pane) dispatch({ type: 'split', pane: pane.id, edge });
    };
    const commands: Command[] = [
      { id: 'openFile', title: 'Open File…', run: () => setPalette('files') },
      { id: 'commandPalette', title: 'Show All Commands', run: () => setPalette('commands') },
      {
        id: 'saveFile',
        title: 'Save File',
        enabled: () => active().tab?.content.type === 'file',
        run: () => {
          const c = active().tab?.content;
          if (c?.type === 'file') void buffers.save(c.path);
        },
      },
      {
        id: 'saveAll',
        title: 'Save All Files',
        run: () => void buffers.flushAll(),
      },
      {
        id: 'revertFile',
        title: 'Revert File to Saved on Disk',
        enabled: () => {
          const c = active().tab?.content;
          return c?.type === 'file' && buffers.get(c.path)?.state === 'dirty';
        },
        run: () => {
          const c = active().tab?.content;
          if (c?.type === 'file') void buffers.revert(c.path);
        },
      },
      {
        id: 'toggleAutoSave',
        title: autoSave ? 'Switch to Manual Save Mode' : 'Switch to Auto-Save Mode',
        run: () => void engine.set({ autoSave: !autoSave }),
      },
      {
        id: 'undoActive',
        title: 'Undo',
        enabled: () => {
          if (treeHistory) return !!treeHistory.undoLabel;
          const t = active().tab;
          return Boolean(t && getUndoRedo(t.id)?.canUndo());
        },
        run: () => {
          if (treeHistory) return treeHistory.undo();
          const t = active().tab;
          if (t) getUndoRedo(t.id)?.undo();
        },
      },
      {
        id: 'redoActive',
        title: 'Redo',
        enabled: () => {
          if (treeHistory) return !!treeHistory.redoLabel;
          const t = active().tab;
          return Boolean(t && getUndoRedo(t.id)?.canRedo());
        },
        run: () => {
          if (treeHistory) return treeHistory.redo();
          const t = active().tab;
          if (t) getUndoRedo(t.id)?.redo();
        },
      },
      { id: 'splitRight', title: 'Split Right', run: () => split('right') },
      { id: 'splitDown', title: 'Split Down', run: () => split('bottom') },
      { id: 'newTab', title: 'New Tab', run: () => openContent({ type: 'newTab', id: newId() }) },
      {
        id: 'closeTab',
        title: 'Close Tab',
        enabled: () => !!active().tab,
        run: () => {
          const { pane, tab } = active();
          if (pane && tab) dispatch({ type: 'close', pane: pane.id, tab: tab.id });
        },
      },
      { id: 'nextTab', title: 'Next Tab', enabled: () => (active().pane?.tabs.length ?? 0) > 1, run: () => stepTab(1) },
      { id: 'previousTab', title: 'Previous Tab', enabled: () => (active().pane?.tabs.length ?? 0) > 1, run: () => stepTab(-1) },
      ...[1, 2, 3, 4].map(
        (n): Command => ({
          id: `focusPane${n}`,
          title: `Focus Pane ${n}`,
          enabled: () => !!(active().l && panesOf(active().l!.root)[n - 1]),
          run: () => {
            const target = latest.current && panesOf(latest.current.root)[n - 1];
            if (target) dispatch({ type: 'focus', pane: target.id });
          },
        }),
      ),
      {
        id: 'toggleView',
        title: 'Toggle View Mode',
        enabled: () => {
          const c = active().tab?.content;
          return c?.type === 'file' && allowedViewsFor(c.path, buffers.get(c.path)?.text, c.view).length > 1;
        },
        run: () => {
          const { pane, tab } = active();
          if (!pane || tab?.content.type !== 'file') return;
          const allowed = allowedViewsFor(tab.content.path, buffers.get(tab.content.path)?.text, tab.content.view);
          const view = allowed[(allowed.indexOf(tab.content.view) + 1) % allowed.length]!;
          dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view });
        },
      },
      { id: 'toggleZen', title: 'Toggle Zen Mode', run: () => dispatch({ type: 'toggleZen' }) },
      {
        id: 'focusTree',
        title: 'Focus File Tree',
        run: () => {
          setWideCollapsed(false);
          setDrawerOpen(true);
          if (latest.current?.zen) dispatch({ type: 'toggleZen' });
          requestAnimationFrame(() => {
            sidebar.current?.querySelector<HTMLElement>('.file-tree__scroll')?.focus({ preventScroll: true });
          });
        },
      },
      { id: 'newTerminal', title: 'New Terminal', run: () => openContent({ type: 'terminal', id: newId() }) },
      { id: 'switchTheme', title: 'Switch Theme', run: cycleTheme },
      { id: 'openSettings', title: 'Open Settings', run: () => openContent({ type: 'settings' }) },
      { id: 'searchWorkspace', title: 'Search Workspace', run: () => openContent({ type: 'search' }) },
      {
        id: 'makeTask', title: 'Make a Linked Task…',
        enabled: () => canMakeTask(active().tab),
        run: () => { const { tab } = active(); if (tab) makeTask(tab); },
      },
      {
        id: 'copyContextBundle',
        title: 'Copy Context Bundle',
        // A board is bundled from its selection (the board's Bundle button), not as JSON.
        enabled: () => {
          const c = active().tab?.content;
          return c?.type === 'file' && !c.path.endsWith('.canvas');
        },
        run: () => {
          const c = active().tab?.content;
          if (c?.type === 'file') bundle({ kind: 'files', paths: [c.path] });
        },
      },
      { id: 'openDeletedFiles', title: 'Open Deleted Files', run: () => openContent({ type: 'deletedFiles' }) },
      { id: 'openBrokenReferences', title: 'Open Broken References', run: () => openContent({ type: 'brokenReferences' }) },
      {
        id: 'showHistory',
        title: 'Show File History',
        enabled: () => active().tab?.content.type === 'file',
        run: () => {
          const c = active().tab?.content;
          if (c?.type === 'file') openContent({ type: 'history', path: c.path });
        },
      },
      { id: 'capture', title: notebookMode ? 'Quick Capture Page' : 'Quick Capture Note', run: () => void createDocument(parentDir, notebookMode ? 'page' : 'md') },
      { id: 'newFile', title: 'New File', run: () => void createDocument(parentDir, 'file') },
      { id: 'appendNote', title: 'Append to Markdown Note', run: () => setAppendFiles(tree.files()) },
      { id: 'newNote', title: 'New Markdown Note', run: () => void createDocument(parentDir, 'md') },
      { id: 'newArticle', title: 'New Wiki Article', run: () => void createDocument(parentDir, 'article') },
      { id: 'newPage', title: 'New Notebook Page', run: () => void newPage(parentDir) },
      { id: 'newBoard', title: 'New Canvas Board', run: () => void newBoard(parentDir) },
      { id: 'newKanban', title: 'New Kanban Board', run: () => void newKanban(parentDir) },
      { id: 'toggleNotebookMode', title: notebookMode ? 'Switch to Workspace Mode' : 'Switch to Notebook Mode', enabled: () => viewModes === 'both', run: toggleShellMode },
      // Developer tools: not even registered (palette, Keyboard Shortcuts) without the app's own source.
      ...(info.selfSourceAvailable ? [
        {
          id: 'generateArchitectureCanvas',
          title: 'Self-Edit: Generate Architecture .canvas Board',
          run: () => {
            const target = 'ARCHITECTURE.canvas' as WsPath;
            void api.invoke('app:generateSelfCanvas', target).then(async (res) => {
              if (res.ok) {
                await tree.refresh();
                tree.reveal(target);
                openFile(target);
              } else {
                setNotice(`Could not generate ARCHITECTURE.canvas: ${'message' in res && res.message ? res.message : res.reason}`);
              }
            });
          },
        },
        {
          id: 'openSelfSource',
          title: 'Self-Edit: Open Notes App Source Workspace',
          run: () => void api.invoke('access:openSelfSource'),
        },
        {
          id: 'selfRebuildAndReload',
          title: 'Self-Edit: Rebuild App & Reload Window',
          run: () => {
            setNotice('Building Notes App from source…');
            void api.invoke('app:selfBuild', 'build').then((res) => {
              if (res.ok) void api.invoke('app:reloadRenderer');
              else setNotice(`Self-build failed — open Settings for full compiler log.`);
            });
          },
        },
      ] satisfies Command[] : []),
      {
        id: 'openLlmSettings',
        title: 'AI: Configure Local LLM & Tasks',
        run: openLlmSettings,
      },
      ...(llmConfig?.tasks ?? []).map<Command>((task) => ({
        id: `llm:${task.id}`,
        title: `AI: ${task.name}`,
        enabled: () => {
          const c = active().tab?.content;
          return c?.type === 'file' && /\.(md|markdown|mdx|txt)$/i.test(c.path);
        },
        run: () => runLlmTaskOnActive(task.id),
      })),
    ];
    return registry.register(commands);
  }, [registry, treeHistory, dispatch, openContent, openLlmSettings, llmConfig, runLlmTaskOnActive, cycleTheme, bundle, makeTask, createDocument, parentDir, newBoard, newPage, newKanban, notebookMode, viewModes, toggleShellMode, tree, openFile, info.selfSourceAvailable, buffers, autoSave, engine]);

  /* ------------------------------------------------------------- render */
  const tabMarker = useCallback(
    (tab: Tab) => {
      if (tab.content.type !== 'file') return null;
      const state = buffers.get(tab.content.path)?.state;
      return state === 'conflict' ? 'conflict' : state === 'dirty' || state === 'saving' ? 'dirty' : null;
    },
    [buffers],
  );
  // Tab markers follow buffer state.
  const [, bumpMarkers] = useState(0);
  useEffect(() => buffers.subscribe('*', (e) => e.type === 'changed' && bumpMarkers((n) => n + 1)), [buffers]);

  const renderPane = useCallback(
    (pane: PaneNode, active: boolean) => (
      <PaneView
        workspaceLabel={workspace.label}
        zen={!!layout?.zen}
        pane={pane}
        active={active}
        services={services}
        buffers={buffers}
        fatigue={fatigue}
        focusTab={focusTab}
        isRestoredTab={(id) => restoredTabs.current.has(id)}
        focusEditor={active ? focusEditor : undefined}
        treeHistory={active ? treeHistory : undefined}
        bufferReady={bufferReady}
        dispatch={dispatch}
        onPainted={painted}
        onRestore={(path, hash) => void restore(path, hash)}
        onRepair={(source, raw, target) => void repair(source, raw, target)}
        onEditDocument={editDocument}
        onMakeTask={makeTask}
        empty={<StartPane registry={registry} notebook={notebookMode} tree={tree} destination={destination} onOpen={(path) => openContent(fileTab(path), pane.id)} onFocus={() => void dispatch({ type: 'focus', pane: pane.id })} />}
        draftReview={draftReview}
        workspaceId={workspace.id}
        sessionId={workspace.sessionId}
        terminals={terminals}
        registry={registry}
        onRefreshTree={() => tree.refresh()}
        autoSave={autoSave}
        onToggleAutoSave={() => void engine.set({ autoSave: !autoSave })}
        notebookMode={notebookMode}
      />
    ),
    [workspace.label, layout?.zen, services, buffers, fatigue, focusTab, treeHistory, bufferReady, dispatch, painted, restore, repair, editDocument, makeTask, destination, openContent, fileTab, draftReview, workspace.id, workspace.sessionId, terminals, registry, tree, autoSave, engine, notebookMode],
  );

  return (
    <FileIconTheme.Provider value={settings?.fileIconTheme ?? 'default'}>
    <div
      className={`app-shell${narrow ? ' is-narrow' : ''}${collapsed ? ' is-collapsed' : ''}${layout?.zen ? ' is-zen' : ''}${notebookMode ? ' is-notebook' : ''}`}
      onFocusCapture={e => trackFocus(e.target)}
      onPointerDownCapture={e => trackFocus(e.target)}
      style={sidebarWidth === null ? undefined : ({ '--app-sidebar-width': `${sidebarWidth}px` } as CSSProperties)}
    >
      <aside className="app-shell__sidebar" ref={sidebar} hidden={layout?.zen}>
        <div
          className="app-shell__resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar (double-click resets)"
          data-testid="sidebar-resize"
          onPointerDown={startSidebarDrag}
          onDoubleClick={() => void engine.set({ sidebarWidth: null })}
        />
        <div className="app-shell__header workspace-heading">
          <button type="button" className="app-shell__icon sidebar-toggle" aria-label={toggleLabel} title={toggleLabel}
            aria-expanded={!collapsed} onClick={() => narrow ? setDrawerOpen(!drawerOpen) : setWideCollapsed(!wideCollapsed)}>
            <Icon name="sidebar" />
          </button>
          <button type="button" className="workspace-heading__open" aria-label="Open…" title={`${workspace.label} · Open another workspace`}
            onClick={() => void api.invoke('access:openWorkspaceDialog')}>
            <img src="./icon.svg" alt="" draggable={false} />
            <span className="app-shell__title">{workspace.label}</span>
            <Icon name="down" />
          </button>
          {sync?.mode === 'pair' && <>
            <button type="button" className="app-shell__icon" data-testid="sync-now" popoverTarget="workspace-sync"
              title={sync.busy ? 'Syncing…' : 'Pull or push changes'} aria-label="Workspace sync" disabled={sync.busy}>
              <Icon name="sync" />
            </button>
            <div id="workspace-sync" className="workspace-sync" popover="auto" role="group" aria-label="Transfer changes">
              {transfers.map(({ kind, label }) => <button key={kind} type="button" className="app-shell__icon"
                popoverTarget="workspace-sync" popoverTargetAction="hide" disabled={sync.busy} onClick={() => transfer(kind)}>
                <Icon name={kind === 'now' ? 'sync' : kind} />{label}
              </button>)}
            </div>
          </>}
          {sync?.mode === 'cloud' && <button type="button" className="app-shell__icon" data-testid="sync-now"
            title={sync.busy ? 'Syncing…' : 'Sync now'} aria-label="Sync workspace now" disabled={sync.busy} onClick={() => transfer('now')}>
            <Icon name="sync" />
          </button>}
          <button type="button" className="app-shell__icon" data-testid="open-settings" title="Settings"
            aria-label="Settings" onClick={() => openContent({ type: 'settings' })}>
            <Icon name="settings" />
          </button>
        </div>
        <WorkspaceActions registry={registry} notebook={notebookMode} modes={viewModes} terminal={shows(settings, 'showTerminalButton')} destination={destination} />
        <ReattachPrompt workspaceId={workspace.id} />
        <div className="app-shell__tree" data-testid="tree-ready" data-ready={treeReady ? 'true' : 'false'}>
          {notebookMode ? (
            <BinderSidebar
              showHiddenFiles={settings?.showHiddenFiles === true}
              tree={tree}
              activePath={activePath}
              renameRequest={renameRequest}
              onOpen={openInPlace}
              onSection={setSection}
              onNewPage={newPage}
              creationItems={creationItems}
              locationItems={locationItems}
              onOpenSettings={() => openContent({ type: 'settings' })}
            />
          ) : (
            <FileTreeView
              importDrop={importDrop}
              locked={!!settings?.treeLocked}
              onLockChange={(treeLocked) => void engine.set({ treeLocked })}
              showHiddenFiles={settings?.showHiddenFiles === true}
              fileExtensions={settings?.fileExtensions ?? 'inline'}
              tree={tree}
              activePath={activePath}
              renameRequest={renameRequest}
              selectRequest={selectRequest}
              waitPendingRef={waitTreeWork}
              caseInsensitive={info.caseInsensitivePaths}
              // An arrow-key preview leaves focus and a narrow window's drawer on the tree; a chosen file closes it.
              onOpen={(path, focus, preview) => {
                setPreviewPath(path);
                if (preview) openInPlace(path, undefined, false, false);
                else openInPlace(path, undefined, focus || narrow);
              }}
              onCommandStart={clearPreview}
              onFocusEditor={() => focusEditor.current?.()}
              onOpenInNewTab={openInNewTab}
              onUndoOperation={previewTab ? () => getUndoRedo(previewTab)?.undo() : queuedTreeActions.undo}
              onRedoOperation={previewTab ? () => getUndoRedo(previewTab)?.redo() : queuedTreeActions.redo}
              creationItems={creationItems}
              onNewFile={(dir) => void createDocument(dir, 'file')}
              extraItems={(row, selectedPaths) => {
                const filesInSelection = selectedPaths.filter((p) => tree.kindOf(p) === 'file');
                const bundleLabel = filesInSelection.length > 1 ? `Copy Context Bundle (${filesInSelection.length} files)` : 'Copy Context Bundle';
                const targetDir = row ? (row.kind === 'dir' ? row.path : wsDirname(row.path)) : ('' as WsPath);
                return [
                  ...(row?.kind === 'file' && selectedPaths.length <= 1 ? [{ label: 'History', run: () => openContent({ type: 'history', path: row.path }) }] : []),
                  {
                    label: bundleLabel,
                    run: () =>
                      bundle(
                        filesInSelection.length > 1
                          ? { kind: 'files', paths: filesInSelection }
                          : row?.kind === 'file'
                            ? { kind: 'files', paths: [row.path] }
                            : { kind: 'folder', path: row ? row.path : ('' as WsPath) },
                      ),
                  },
                  ...locationItems(targetDir),
                  { label: 'Deleted Files', run: () => openContent({ type: 'deletedFiles' }) },
                  { label: 'Broken References', run: () => openContent({ type: 'brokenReferences' }) },
                  { label: 'Settings', run: () => openContent({ type: 'settings' }) },
                ];
              }}
            />
          )}
        </div>
        <div className="workspace-foot">
          {!notebookMode && <>
            {shows(settings, 'showRecentOperations') && <RecentOperations
              ops={operations}
              allowAction={allowOperation}
              onUndone={(op) => void undone(op)}
              onRedone={(op) => void redone(op)}
              onShowHistory={(path) => openContent({ type: 'history', path })}
            />}
            {shows(settings, 'showLinksPanel') && <LinksPanel path={activePath} onOpen={(p) => openFile(p)} />}
          </>}
          <Nearby sessionId={workspace.sessionId} file={current?.content.type === 'file' ? current.content.path : null} buffers={buffers}
            hideUnlessOn={!shows(settings, 'showNearby')} />
          {shows(settings, 'showExternalChanges') && <ExternalChanges limit={settings?.historyLimits?.reviewPaths} buffers={buffers} onOpen={openFile} onReview={(path) => openContent({ type: 'history', path })} />}
        </div>
      </aside>
      <main className="app-shell__main" onPointerDownCapture={() => setDrawerOpen(false)} onFocusCapture={() => setDrawerOpen(false)}>
        <LiveUpdatesNotice key={workspace.sessionId} sessionId={workspace.sessionId} />
        {exit.error && (
          <div className="recovery-notice is-error" role="alert">
            <span>{exit.error}</span>
            <button type="button" className="app-shell__link" onClick={exit.dismiss}>Dismiss</button>
          </div>
        )}
        {appendFiles && <AppendNotePrompt files={appendFiles} close={() => setAppendFiles(null)}
          append={async (path, text) => {
            const refreshed = await appendToNote(api, buffers, workspace.sessionId, path, text);
            setAppendFiles(null);
            setNotice(refreshed ? `Appended to ${path}` : `Saved. Reopen ${path} to see the change.`);
          }}
        />}
        {naming && <NewFilePrompt {...naming} exists={(path) => tree.has(path)} close={() => setNaming(null)}
          create={async (path) => {
            const initial = naming.article ? articleTemplate(wsBasename(path).replace(/\.[^.]+$/, ''))
              : /\.(page|canvas)$/i.test(path) ? EMPTY_BOARD : /\.kanban$/i.test(path) ? EMPTY_KANBAN : '';
            const result = await api.invoke('fs:createFile', path, initial);
            if (!result.ok) throw new Error(result.reason === 'conflict' ? 'That file already exists.' : result.message ?? result.reason);
            setNaming(null);
            // The missing-file effect closes clean tabs absent from the tree.
            // Wait for the listing before opening the newly saved document.
            try {
              await tree.refresh();
            } catch {
              setNotice(`Created ${path}. Could not refresh the file list.`);
              return;
            }
            tree.reveal(path);
            if (naming.article) openForEditing(path);
            openInPlace(path, viewRuleFor(path).default);
          }}
        />}
        <RecoveryNotices
          workspaceId={workspace.id}
          buffers={buffers}
          onReview={(path) => { openContent({ type: 'history', path }); setDraftReview(path); }}
          onOpen={openFile}
          onCopy={async (path) => {
            const buffer = buffers.get(path);
            if (!buffer) return;
            const copy = wsDuplicateName(path, (candidate) => tree.has(candidate));
            try {
              const result = await api.invoke('fs:createFile', copy, buffer.text);
              if (!result.ok) return setNotice(`Could not create ${copy}. ${result.reason}`);
              await tree.refresh();
              tree.reveal(copy);
              setConfirmation(`Saved a copy as ${copy}.`);
            } catch (error) {
              setNotice(error instanceof Error ? error.message : String(error));
            }
          }}
        />
        {outsideMove && (
          <div className="app-shell__toast" role="status" data-testid="moved-outside">
            <span>{outsideMove.operation.label}</span>
            <button type="button" onClick={() => void undoOutsideMove()}>
              Undo
            </button>
            <button type="button" aria-label="Dismiss" onClick={() => setOutsideMove(null)}>
              ×
            </button>
          </div>
        )}
        {createdTask && (
          <div className="app-shell__toast" role="status" data-testid="task-created">
            <span>Task added to {wsBasename(createdTask.task.board)} · {createdTask.task.lane}</span>
            <button type="button" data-testid="task-open" onClick={() => openTask(createdTask.task)}>Open task</button>
            <button type="button" data-testid="task-preview" onClick={() => setBundlePrompt({
              label: 'Task and source at creation',
              build: async (exclude) => taskBundle(createdTask, exclude),
            })}>Preview context</button>
            <button type="button" data-testid="task-undo" onClick={async () => {
              if (!allowOperation(createdTask.operation)) return;
              const result = await api.invoke('ops:undo', createdTask.operation.id, false);
              if (result.ok) await undone(createdTask.operation);
              else if (result.reason === 'changedSince') {
                setNotice('The board changed after the task was added. Review its History before making further changes.');
                openContent({ type: 'history', path: createdTask.task.board });
              } else setNotice(result.message ?? 'Could not undo the task.');
            }}>Undo</button>
            <button type="button" aria-label="Dismiss task confirmation" onClick={() => setCreatedTask(null)}>×</button>
          </div>
        )}
        {llmJob && (
          <div className="app-shell__toast" role="status" data-testid="llm-progress">
            <span>{`Running "${llmJob.taskName}" with ${llmJob.model}…`}</span>
            <button
              type="button"
              data-testid="llm-cancel"
              onClick={() => {
                void api.invoke('llm:cancel', llmJob.requestId);
                setLlmJob(null);
              }}
            >
              Cancel
            </button>
          </div>
        )}
        {llmDone && (
          <div className="app-shell__toast" role="status" data-testid="llm-done">
            <span>{llmDone.summary}</span>
            {llmDone.primarySvg && (
              <button
                type="button"
                data-testid="llm-open-svg"
                onClick={() => {
                  openFile(llmDone.primarySvg!);
                  setLlmDone(null);
                }}
              >
                Open SVG
              </button>
            )}
            <button type="button" data-testid="llm-undo" onClick={() => void undoLlmDone()}>
              Undo
            </button>
            <button type="button" aria-label="Dismiss AI confirmation" onClick={() => setLlmDone(null)}>
              ×
            </button>
          </div>
        )}
        {llmError && (
          <div className="app-shell__toast" role="alert" data-testid="llm-error">
            <span>{llmError}</span>
            <button
              type="button"
              data-testid="llm-open-settings"
              onClick={() => {
                setLlmError(null);
                openLlmSettings();
              }}
            >
              AI Settings
            </button>
            <button type="button" aria-label="Dismiss AI error" onClick={() => setLlmError(null)}>
              ×
            </button>
          </div>
        )}
        {confirmation && (
          <div className="app-shell__toast" role="status">
            <span>{confirmation}</span>
            <button type="button" aria-label="Dismiss confirmation" onClick={() => setConfirmation(null)}>×</button>
          </div>
        )}
        {notice && (
          <div className="app-shell__notice" role="alert" onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}
        {layout &&
          (notebookMode && activePaneNode ? (
            <section className="app-shell__notebook-pane" data-testid="notebook-pane">
              {renderPane(activePaneNode, true)}
            </section>
          ) : (
            <PaneLayoutView
              layout={layout}
              dispatch={dispatch}
              tabTitle={(tab) => (tab.content.type === 'file' ? wsBasename(tab.content.path) : titleOf(tab.content))}
              tabTooltip={(tab) => titleOf(tab.content)}
              tabMarker={tabMarker}
              renderPane={renderPane}
              onDropPath={onDropPath}
              onNewTab={(paneId) => openContent({ type: 'newTab', id: newId() }, paneId)}
              newTabTooltip={registry.bindingOf('newTab') ? `New tab (${registry.bindingOf('newTab')})` : 'New tab'}
            />
          ))}
      </main>
      {palette && <CommandPalette mode={palette} registry={registry} files={() => tree.files()} onOpenFile={(p) => openFile(p)} onClose={() => setPalette(null)} />}
      {taskPrompt && <TaskPrompt source={taskPrompt} sessionId={workspace.sessionId} preferred={preferredBoard.current}
        buffers={buffers} exists={(path) => tree.has(path)} onClose={() => setTaskPrompt(null)} onOpen={openTask}
        onAdded={({ operation, task }) => {
          preferredBoard.current = task.board;
          setTaskPrompt(null);
          setCreatedTask({ operation, task, source: taskPrompt.path, excerpt: taskPrompt.excerpt, unsaved: buffers.hasUnsaved(taskPrompt.path) });
          void Promise.all([tree.refresh(), buffers.refresh(task.board)]).catch(() => setNotice('Task saved, but the board could not be refreshed. Reopen it to see your task.'));
        }} />}
      {bundlePrompt && <BundlePrompt {...bundlePrompt} onCopied={() => setConfirmation('Context copied to the clipboard.')} onClose={() => setBundlePrompt(null)} />}
      {movePrompt && (
        <MovePrompt
          from={movePrompt.from}
          to={movePrompt.to}
          plan={movePrompt.plan}
          skip={movePrompt.skip}
          onChoose={(choice, always) => {
            setMovePrompt(null);
            if (always) void api.invoke('appState:set', workspace.id, AUTO_UPDATE_LINKS_KEY, true);
            movePrompt.resolve(choice);
          }}
        />
      )}
      {unsavedPrompt && (
        <div className="move-prompt__backdrop" onClick={() => setUnsavedPrompt(null)}>
          <div className="move-prompt" role="dialog" aria-modal="true" data-testid="unsaved-prompt" onClick={(e) => e.stopPropagation()}>
            <div className="move-prompt__title">{`Save changes to ${wsBasename(unsavedPrompt.path)}?`}</div>
            <p>{`Manual Save is active and ${unsavedPrompt.path} has unsaved edits. Choosing "Don't Save" still keeps a backup snapshot in File History.`}</p>
            <div className="move-prompt__actions">
              <button type="button" onClick={() => setUnsavedPrompt(null)}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const { path, command } = unsavedPrompt;
                  setUnsavedPrompt(null);
                  void buffers.revert(path).then(() => {
                    if (buffers.get(path)?.state === 'clean' && !buffers.hasUnsaved(path)) applyNow(command);
                  });
                }}
              >
                {"Don't Save"}
              </button>
              <button
                type="button"
                className="is-primary"
                onClick={() => {
                  const { path, command } = unsavedPrompt;
                  setUnsavedPrompt(null);
                  void buffers.save(path).then(() => {
                    if (buffers.get(path)?.state === 'clean' && !buffers.hasUnsaved(path)) applyNow(command);
                  });
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </FileIconTheme.Provider>
  );
}
