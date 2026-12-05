import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { WorkspaceInfo } from '../../contracts/access';
import { AUTO_UPDATE_LINKS_KEY, type AppInfo } from '../../contracts/app';
import type { FileBuffer } from '../../contracts/buffer-store';
import type { Bundle, BundleScope } from '../../contracts/context-bundler';
import type { MoveOptions, OperationSummary } from '../../contracts/operation-stack';
import type { Layout, LayoutCommand, PaneNode, SplitEdge, Tab, TabContent } from '../../contracts/pane-layout';
import type { WsPath } from '../../contracts/paths';
import type { MovedOutside, MovePlan } from '../../contracts/reference-index';
import type { ViewMode, ViewServices } from '../../contracts/view-renderers';
import type { WhiteboardFiles } from '../../contracts/views';
import type { Command, CommandRegistry } from '../../contracts/command-palette';
import { behavior, getConfig } from '../../shared/config';
import { wsBasename, wsDirname, wsDuplicateName, wsIsWithin, wsJoin } from '../../shared/workspace-path';
import { createBufferStore, type BufferStoreHandle } from '../buffer-store';
import { CommandPalette, type PaletteMode } from '../command-palette/CommandPalette';
import { createCommandRegistry } from '../command-palette/registry';
import { createConflictFatigue } from '../conflict-bar/fatigue';
import { createFileTree, type FileTreeHandle } from '../file-tree';
import { FileTreeView } from '../file-tree/FileTreeView';
import { LinksPanel } from '../links-panel/LinksPanel';
import { SearchView } from '../search-view/SearchView';
import { requestReveal } from '../view-renderers/reveal';
import { api } from '../ipc';
import { activeTab, applyLayout, emptyLayout, findPane, panesOf, restoreLayout, sameContent } from '../pane-layout/model';
import { PaneLayoutView } from '../pane-layout/PaneLayoutView';
import { createTerminalSessions } from '../terminal-view/sessions';
import { createThemeEngine } from '../theme-engine';
import { ThemeContext } from '../theme-engine/context';
import { needsBuffer, viewRuleFor } from '../view-renderers/rules';
import { preloadView } from '../view-renderers/ViewRenderer';
import { CardEditor, TextCardEditor } from './CardEditor';
import { BundlePrompt } from './BundlePrompt';
import { MovePrompt } from './MovePrompt';
import { PaneView, titleOf } from './PaneView';
import { ReattachPrompt, RecentOperations } from './Sidebar';
import { clampSidebarWidth } from './sidebar-width';
import { useTabHolds } from './tab-holds';
import './app-shell.css';

/** Per workspace: the pane session (Phase 3 decision 4). */
const LAYOUT_KEY = 'pane.layout';
/** Phase 1's restored file; read once to seed a session that has none. */
const LAST_PATH_KEY = 'pane.lastPath';
/** What New Board writes: an empty JSON Canvas file. */
const EMPTY_BOARD = '{\n\t"nodes": [],\n\t"edges": []\n}\n';

const newId = () => crypto.randomUUID();
/** A double-click puts back the tab its first click replaced only if that click was this recent. */
const fileTab = (path: WsPath, view?: ViewMode): TabContent => ({ type: 'file', path, view: view ?? viewRuleFor(path).default });

interface MovePromptState {
  from: WsPath;
  to: WsPath;
  plan: MovePlan;
  skip: WsPath[];
  resolve(choice: MoveOptions | null): void;
}

/** The unsaved text goes to History before a conflict shows or Accept Disk discards it (VISION Clarification 4). */
const recordUnsaved = async (buffer: Readonly<FileBuffer>) => {
  await api.invoke('history:recordLocalUnsaved', buffer.path, buffer.text);
};

/**
 * Block: app-shell (renderer). Composition root: the file tree plus
 * pane-layout, with view-renderers in every pane.
 */
export function AppShell() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const theme = useMemo(() => createThemeEngine(api, getConfig().tokens, document.documentElement), []);
  const registry = useMemo(() => (info ? createCommandRegistry(behavior('keymap'), info.platform === 'darwin') : null), [info]);
  const cycleTheme = useCallback(() => void theme.cycle(), [theme]);

  useEffect(() => {
    // The chosen theme is on the root before the app first paints.
    void Promise.all([api.invoke('app:getInfo'), theme.start()]).then(([i]) => setInfo(i));
    const off = api.on('access:workspaceChanged', setWorkspace);
    void api.invoke('access:openLastWorkspace').then((w) => w && setWorkspace(w));
    return off;
  }, [theme]);

  // App hotkeys win over editors: the capture phase sees the key first (Phase 3 decision 6).
  useEffect(() => {
    if (!registry) return;
    const onKey = (e: KeyboardEvent) => {
      if (registry.dispatch(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    // Hotkeys pressed inside a Live Web page reach main, not this window (Phase 5 decision 9).
    const offWeb = api.on('web:key', (input) => registry.dispatch(input));
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offWeb();
    };
  }, [registry]);

  const buffers = useMemo(
    () =>
      info
        ? createBufferStore({
            api,
            autosaveDebounceMs: behavior('autosaveDebounceMs'),
            caseInsensitive: info.caseInsensitivePaths,
            beforeConflict: recordUnsaved,
            beforeDiscard: recordUnsaved,
          })
        : null,
    [info],
  );

  useEffect(() => {
    if (!buffers) return;
    const stop = buffers.connect();
    const off = api.on('app:flushBeforeClose', () => {
      void buffers.flushAll().finally(() => api.send('app:flushComplete'));
    });
    return () => {
      off();
      stop();
    };
  }, [buffers]);

  if (!info || !buffers || !registry) return <div className="app-shell" />;
  return workspace ? (
    <ThemeContext.Provider value={theme}>
      <Workspace key={workspace.id} workspace={workspace} info={info} buffers={buffers} registry={registry} cycleTheme={cycleTheme} />
    </ThemeContext.Provider>
  ) : (
    <div className="app-shell">
      <aside className="app-shell__sidebar">
        <div className="app-shell__header">Workspace</div>
        <div className="app-shell__empty">No folder open</div>
      </aside>
      <main className="app-shell__main">
        <div className="app-shell__header">{`${info.name} ${info.version}`}</div>
        <div className="app-shell__empty">
          <button type="button" className="app-shell__button" onClick={() => void api.invoke('access:openWorkspaceDialog')}>
            Open Folder…
          </button>
        </div>
      </main>
    </div>
  );
}

function Workspace({ workspace, info, buffers, registry, cycleTheme }: { workspace: WorkspaceInfo; info: AppInfo; buffers: BufferStoreHandle; registry: CommandRegistry; cycleTheme(): void }) {
  const [movePrompt, setMovePrompt] = useState<MovePromptState | null>(null);
  /** The sidebar shows the tree or Search (Phase 6 decision 6, revised): Search stays while files open. */
  const [sidebarMode, setSidebarMode] = useState<'files' | 'search'>('files');
  const [searchFocus, setSearchFocus] = useState(0);
  const [bundlePrompt, setBundlePrompt] = useState<{ label: string; bundle: Bundle | null; error: string | null } | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const latest = useRef(layout);
  latest.current = layout;
  const dispatch = useCallback((command: LayoutCommand) => setLayout((l) => (l ? applyLayout(l, command, newId) : l)), []);
  /** Only a tab the user opens takes focus; tabs restored at startup do not. */
  const [focusTab, setFocusTab] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [outsideMove, setOutsideMove] = useState<MovedOutside | null>(null);
  const [treeReady, setTreeReady] = useState(false);
  const engine = useContext(ThemeContext)!;
  const settings = useSyncExternalStore(engine.subscribe, engine.settings);
  /** The width while the sidebar's edge is dragged; settings get it when it is let go. */
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const sidebar = useRef<HTMLElement>(null);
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

  const tree = useMemo<FileTreeHandle>(
    () =>
      createFileTree({
        api,
        workspaceId: workspace.id,
        caseInsensitive: info.caseInsensitivePaths,
        // VISION Clarification 7: show what a move rewrites before it runs, unless the workspace says always.
        async confirmMove(from, to) {
          const skip = buffers.unsavedPaths();
          const plan = await api.invoke('refs:planMove', from, to, skip);
          const update: MoveOptions = { rewriteReferences: true, skip };
          if (!plan.rewrites.length && !plan.listedOnly.length && !plan.skipped.length) return update;
          if ((await api.invoke('appState:get', workspace.id, AUTO_UPDATE_LINKS_KEY)) === true) return update;
          return new Promise<MoveOptions | null>((resolve) => setMovePrompt({ from, to, plan, skip, resolve }));
        },
        // Tabs follow the moved file; rewritten files the watcher never reports are refreshed (the moved file comes first).
        afterMove: (operation, from) => {
          if (from) setLayout((l) => (l ? applyLayout(l, { type: 'retarget', from, to: operation.touched[0]! }, newId) : l));
          operation.touched.slice(1).forEach((path) => void buffers.refresh(path));
        },
      }),
    [workspace.id, info, buffers],
  );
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
    const restored = Promise.all([api.invoke('appState:get', workspace.id, LAYOUT_KEY), api.invoke('appState:get', workspace.id, LAST_PATH_KEY)]).then(([saved, last]) => {
      let l = restoreLayout(saved, (path, view) => {
        const rule = viewRuleFor(path);
        return rule.allowed.includes(view) ? view : rule.default;
      });
      if (!l) {
        l = emptyLayout(newId);
        if (typeof last === 'string') l = applyLayout(l, { type: 'open', content: fileTab(last as WsPath) }, newId);
      }
      const active = panesOf(l.root)
        .map(activeTab)
        .filter((t): t is Tab => t?.content.type === 'file');
      firstPaint.pending = new Set(active.filter((t) => t.content.type === 'file' && needsBuffer(t.content.path, t.content.view)).map((t) => t.id));
      for (const t of active) if (t.content.type === 'file') void preloadView(t.content.view).then(() => t.content.type === 'file' && t.content.view !== 'board' && performance.mark(t.content.view === 'rich' ? 'rich:loaded' : t.content.view === 'markdown' ? 'markdown:loaded' : 'monaco:loaded'));
      // A restored terminal tab waits for Start: no shell runs until asked for (Phase 7 decision 5).
      terminals.markRestored(panesOf(l.root).flatMap((p) => p.tabs.flatMap((t) => (t.content.type === 'terminal' ? [t.content.id] : []))));
      setLayout(l);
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
  }, [tree, workspace.id, firstPaint, terminals]);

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
    for (const pane of panesOf(layout.root)) for (const tab of pane.tabs) if (tab.content.type === 'terminal') ids.add(tab.content.id);
    terminals.retain(ids);
  }, [layout, terminals]);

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
  const openContent = useCallback(
    (content: TabContent, pane?: string) => {
      setLayout((l) => {
        if (!l) return l;
        const next = applyLayout(l, { type: 'open', content, ...(pane ? { pane } : {}) }, newId);
        setFocusTab(activeTab(findPane(next, next.activePane))?.id ?? null);
        return next;
      });
    },
    [],
  );
  const openFile = useCallback((path: WsPath, view?: ViewMode) => openContent(fileTab(path, view)), [openContent]);

  /*
   * The tree (Phase 3 decision 1): a click puts the file in the active tab, a double-click gives it a tab of its own.
   * A double-click's first click has already replaced the active tab, so the double-click puts that tab back first.
   */
  const lastReplace = useRef<{ path: WsPath; pane: string; tab: string; previous: TabContent; at: number } | null>(null);
  const openInPlace = useCallback(
    (path: WsPath) => {
      const l = latest.current;
      const content = fileTab(path);
      const pane = l ? findPane(l, l.activePane) : undefined;
      const tab = activeTab(pane);
      if (tab && sameContent(tab.content, content)) return;
      // A terminal is never replaced (its shell would die), and a file already open in the pane is focused.
      if (!pane || !tab || tab.content.type === 'terminal' || pane.tabs.some((t) => sameContent(t.content, content))) {
        lastReplace.current = null;
        openContent(content);
        return;
      }
      const fresh: Tab = { id: newId(), content };
      lastReplace.current = { path, pane: pane.id, tab: fresh.id, previous: tab.content, at: performance.now() };
      setLayout((cur) => (cur ? applyLayout(cur, { type: 'replace', pane: pane.id, tab: tab.id, with: fresh }, newId) : cur));
      setFocusTab(fresh.id);
    },
    [openContent],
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
    [openContent],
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
    [tree, openContent],
  );

  /** What a board knows about files comes from the tree, which the watcher keeps live. */
  const boardFiles = useMemo<WhiteboardFiles>(() => ({ stat: (p) => tree.stat(p), subscribe: (l) => tree.subscribe(l), files: () => tree.files() }), [tree]);

  /** Extract to Note File: the note is written, then the tree learns of it before the card points at it. */
  const createNote = useCallback(
    async (path: WsPath, text: string) => {
      const result = await api.invoke('fs:createFile', path, text);
      if (result.ok) await tree.refresh();
      return result.ok;
    },
    [tree],
  );

  /** Copy Context Bundle (Phase 6 decisions 8–11): unsaved buffer text goes in, marked, so the bundle matches the screen. */
  const bundle = useCallback(
    (scope: BundleScope) => {
      const label = scope.kind === 'board' ? `${scope.nodeIds.length} ${scope.nodeIds.length === 1 ? 'card' : 'cards'} on ${wsBasename(scope.path)}` : scope.kind === 'folder' ? scope.path || workspace.label : scope.paths.map(wsBasename).join(', ');
      setBundlePrompt({ label, bundle: null, error: null });
      const unsaved: Record<string, string> = {};
      for (const p of buffers.unsavedPaths()) {
        const b = buffers.get(p);
        if (b) unsaved[p] = b.text;
      }
      api.invoke('bundle:build', { scope, unsaved }).then(
        (built) => setBundlePrompt((s) => (s && s.label === label ? { ...s, bundle: built } : s)),
        (e: unknown) => setBundlePrompt((s) => (s && s.label === label ? { ...s, error: `Could not build the bundle: ${e instanceof Error ? e.message : String(e)}` } : s)),
      );
    },
    [buffers, workspace.label],
  );

  const services = useMemo<ViewServices>(() => {
    const s: ViewServices = {
      buffers,
      workspaceId: workspace.id,
      files: boardFiles,
      open: openFile,
      createNote,
      renderCardEditor: (path) => <CardEditor path={path} services={s} />,
      renderTextEditor: (props) => <TextCardEditor {...props} services={s} />,
      registerCommands: (commands) => registry.register(commands),
      bundle,
      recordUnsaved: async (path, text) => {
        await api.invoke('history:recordLocalUnsaved', path, text);
      },
    };
    return s;
  }, [buffers, workspace.id, boardFiles, openFile, createNote, registry, bundle]);

  const newBoard = useCallback(
    async (parent: WsPath) => {
      const wanted = wsJoin(parent, 'Untitled.canvas');
      const path = tree.has(wanted) ? wsDuplicateName(wanted, (c) => tree.has(c)) : wanted;
      const result = await api.invoke('fs:createFile', path, EMPTY_BOARD);
      if (!result.ok) {
        setNotice(`Could not create ${path}: ${result.reason}`);
        return;
      }
      await tree.refresh();
      tree.reveal(path);
      openFile(path);
    },
    [tree, openFile],
  );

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

  /** After an undo: the tree, and every touched buffer except what a move put back elsewhere. */
  const undone = useCallback(
    async (op: OperationSummary) => {
      await tree.refresh();
      const moved = op.kind === 'move' ? op.touched[0] : undefined;
      for (const path of op.touched) if (!moved || !wsIsWithin(path, moved, info.caseInsensitivePaths)) await buffers.refresh(path);
    },
    [tree, buffers, info],
  );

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
      { id: 'splitRight', title: 'Split Right', run: () => split('right') },
      { id: 'splitDown', title: 'Split Down', run: () => split('bottom') },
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
          return c?.type === 'file' && viewRuleFor(c.path).allowed.length > 1;
        },
        run: () => {
          const { pane, tab } = active();
          if (!pane || tab?.content.type !== 'file') return;
          const { allowed } = viewRuleFor(tab.content.path);
          const view = allowed[(allowed.indexOf(tab.content.view) + 1) % allowed.length]!;
          dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view });
        },
      },
      { id: 'toggleZen', title: 'Toggle Zen Mode', run: () => dispatch({ type: 'toggleZen' }) },
      { id: 'newTerminal', title: 'New Terminal', run: () => openContent({ type: 'terminal', id: newId() }) },
      { id: 'switchTheme', title: 'Switch Theme', run: cycleTheme },
      { id: 'openSettings', title: 'Open Settings', run: () => openContent({ type: 'settings' }) },
      {
        id: 'searchWorkspace',
        title: 'Search Workspace',
        run: () => {
          if (latest.current?.zen) dispatch({ type: 'toggleZen' });
          setSidebarMode('search');
          setSearchFocus((n) => n + 1);
        },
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
    ];
    return registry.register(commands);
  }, [registry, dispatch, openContent, cycleTheme, bundle]);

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
        pane={pane}
        active={active}
        services={services}
        buffers={buffers}
        fatigue={fatigue}
        focusTab={focusTab}
        bufferReady={bufferReady}
        dispatch={dispatch}
        onPainted={painted}
        onRestore={(path, hash) => void restore(path, hash)}
        onRepair={(source, raw, target) => void repair(source, raw, target)}
        workspaceId={workspace.id}
        terminals={terminals}
      />
    ),
    [services, buffers, fatigue, focusTab, bufferReady, dispatch, painted, restore, repair, workspace.id, terminals],
  );

  const current = layout ? activeTab(findPane(layout, layout.activePane)) : undefined;
  const activePath = current && (current.content.type === 'file' || current.content.type === 'history') ? current.content.path : null;
  return (
    <div className={`app-shell${layout?.zen ? ' is-zen' : ''}`} style={sidebarWidth === null ? undefined : ({ '--app-sidebar-width': `${sidebarWidth}px` } as CSSProperties)}>
      {!layout?.zen && (
        <aside className="app-shell__sidebar" ref={sidebar}>
          <div
            className="app-shell__resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar (double-click resets)"
            data-testid="sidebar-resize"
            onPointerDown={startSidebarDrag}
            onDoubleClick={() => void engine.set({ sidebarWidth: null })}
          />
          <div className="app-shell__header">
            <button
              type="button"
              className="app-shell__icon"
              data-testid="new-terminal"
              title="New terminal"
              aria-label="New terminal"
              onClick={() => openContent({ type: 'terminal', id: newId() })}
            >
              &gt;_
            </button>
            <span className="app-shell__title">{workspace.label}</span>
            <button type="button" className="app-shell__link" onClick={() => void api.invoke('access:openWorkspaceDialog')}>
              Open…
            </button>
          </div>
          <ReattachPrompt workspaceId={workspace.id} />
          <div className="app-shell__modes" role="tablist" aria-label="Sidebar">
            <button type="button" role="tab" aria-selected={sidebarMode === 'files'} className="app-shell__mode" data-testid="sidebar-files" onClick={() => setSidebarMode('files')}>
              Files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarMode === 'search'}
              className="app-shell__mode"
              data-testid="sidebar-search"
              title="Search the workspace (Mod+Shift+F)"
              onClick={() => {
                setSidebarMode('search');
                setSearchFocus((n) => n + 1);
              }}
            >
              Search
            </button>
          </div>
          {sidebarMode === 'search' && (
            <div className="app-shell__search">
              <SearchView
                focusTick={searchFocus}
                onLeave={() => setSidebarMode('files')}
                onOpen={(p, line) => {
                  if (line) requestReveal(p, line);
                  openInPlace(p);
                }}
              />
            </div>
          )}
          {/* The tree stays mounted under Search, so its expansion and scroll survive the switch. */}
          <div className="app-shell__tree" hidden={sidebarMode !== 'files'} data-testid="tree-ready" data-ready={treeReady ? 'true' : 'false'}>
            <FileTreeView
              tree={tree}
              activePath={activePath}
              onOpen={openInPlace}
              onOpenInNewTab={openInNewTab}
              extraItems={(row) => [
                ...(row?.kind === 'file' ? [{ label: 'History', run: () => openContent({ type: 'history', path: row.path }) }] : []),
                { label: 'Copy Context Bundle', run: () => bundle(row?.kind === 'file' ? { kind: 'files', paths: [row.path] } : { kind: 'folder', path: row ? row.path : ('' as WsPath) }) },
                { label: 'New Board', run: () => void newBoard(row ? (row.kind === 'dir' ? row.path : wsDirname(row.path)) : ('' as WsPath)) },
                { label: 'Deleted Files', run: () => openContent({ type: 'deletedFiles' }) },
                { label: 'Broken References', run: () => openContent({ type: 'brokenReferences' }) },
                { label: 'Settings', run: () => openContent({ type: 'settings' }) },
              ]}
            />
          </div>
          <RecentOperations onUndone={(op) => void undone(op)} onShowHistory={(path) => openContent({ type: 'history', path })} />
          <LinksPanel path={activePath} onOpen={(p) => openFile(p)} />
        </aside>
      )}
      <main className="app-shell__main">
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
        {notice && (
          <div className="app-shell__notice" role="alert" onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}
        {layout && (
          <PaneLayoutView
            layout={layout}
            dispatch={dispatch}
            tabTitle={(tab) => (tab.content.type === 'file' ? wsBasename(tab.content.path) : titleOf(tab.content))}
            tabTooltip={(tab) => titleOf(tab.content)}
            tabMarker={tabMarker}
            renderPane={renderPane}
            onDropPath={onDropPath}
          />
        )}
      </main>
      {palette && <CommandPalette mode={palette} registry={registry} files={() => tree.files()} onOpenFile={(p) => openFile(p)} onClose={() => setPalette(null)} />}
      {bundlePrompt && <BundlePrompt {...bundlePrompt} onClose={() => setBundlePrompt(null)} />}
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
    </div>
  );
}
