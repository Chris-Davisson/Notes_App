import type { AppSettings } from '../../contracts/theme-engine';
import { visibleFileViews } from './feature-views';
import { lazy, Suspense, useId, useContext, useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import type { BufferStore, FileBuffer } from '../../contracts/buffer-store';
import type { CommandRegistry } from '../../contracts/command-palette';
import type { DeletedFile, HistoryEntry } from '../../contracts/history';
import type { LayoutCommand, PaneNode, Tab } from '../../contracts/pane-layout';
import type { FileStat, WsPath } from '../../contracts/paths';
import { isLook, type ViewMode, type ViewServices } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { noteLayout } from '../../shared/article';
import { isObsidianKanbanMarkdown } from '../../shared/kanban-format';
import { wsDirname } from '../../shared/workspace-path';
import { Icon } from '../styles/Icon';
import { useCompactBar } from '../styles/useCompactBar';
import { ConflictBar } from '../conflict-bar/ConflictBar';
import type { ConflictFatigue } from '../conflict-bar/fatigue';
import { activeTab } from '../pane-layout/model';
import { allowedViewsFor, hasSourceBackup, needsBuffer, viewLabelFor } from '../view-renderers/rules';
import type { TerminalSessions } from '../terminal-view/sessions';
import { readingPlaces } from '../view-renderers/reading-places';
import { requestReveal } from '../view-renderers/reveal';
import { canMakeTask } from '../view-renderers/task-source';
import { getUndoRedo, useUndoRedo } from '../view-renderers/undo-redo';
import { ViewRenderer } from '../view-renderers/ViewRenderer';
import { ViewBoundary } from './ViewBoundary';
import { displayPageTitle } from './binder-model';
import type { TreeHistory } from './tree-history';

const IS_MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const UNDO_HINT = IS_MAC ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)';
const REDO_HINT = IS_MAC ? 'Redo (⌘⇧Z)' : 'Redo (Ctrl+Shift+Z / Ctrl+Y)';

const SourceFallback = lazy(() => import('../code-view/SourceFallback'));
const HistoryView = lazy(() => import('../history-view/HistoryView').then((m) => ({ default: m.HistoryView })));
const DeletedFilesView = lazy(() => import('../history-view/DeletedFilesView').then((m) => ({ default: m.DeletedFilesView })));
const BrokenReferencesView = lazy(() => import('../broken-references/BrokenReferencesView').then((m) => ({ default: m.BrokenReferencesView })));
import { extensionOf } from '../../shared/mime';
import { preferredView } from '../../shared/file-kind/views';
import { ThemeContext, useShows } from '../theme-engine/context';
const SettingsView = lazy(() => import('../theme-engine/SettingsView').then((m) => ({ default: m.SettingsView })));
const SearchView = lazy(() => import('../search-view/SearchView').then((m) => ({ default: m.SearchView })));
const TerminalView = lazy(() => import('../terminal-view/TerminalView').then((m) => ({ default: m.TerminalView })));

export interface PaneViewProps {
  settings?: AppSettings | null;
  empty: ReactNode;
  draftReview: WsPath | null;
  pane: PaneNode;
  active: boolean;
  services: ViewServices;
  buffers: BufferStore;
  fatigue: ConflictFatigue;
  /** The tab that takes focus when it mounts (one the user just opened), or null. */
  focusTab: string | null;
  /** True for tabs restored at startup (keeps restored media silent). */
  isRestoredTab?(id: string): boolean;
  focusEditor?: Ref<() => void>;
  treeHistory?: TreeHistory;
  /** Whether the tab's buffer hold has landed, so its text view can mount. */
  bufferReady(tab: Tab): boolean;
  dispatch(command: LayoutCommand): void;
  /** The tab's view painted; the first paint of each restored tab releases the background pass. */
  onPainted(tab: Tab): void;
  onRestore(path: WsPath, hash: string): void;
  onRepair(source: WsPath, raw: string, target: WsPath): void;
  onEditDocument(path: WsPath, choice: 'copy' | 'backup'): Promise<void>;
  onMakeTask(tab: Tab): void;
  workspaceId: string;
  sessionId: string;
  workspaceLabel: string;
  zen: boolean;
  terminals: TerminalSessions;
  registry?: CommandRegistry;
  onRefreshTree?(): Promise<void>;
  autoSave?: boolean;
  onToggleAutoSave?(): void;
  /** Calm Notebook/Binder shell mode: hides IDE split/code chrome in the pane header. */
  notebookMode?: boolean;
}

/** Paths whose next opening stays in Markdown even when the note asks for the Wiki look (a just-created article). */
const editOnOpen = new Set<WsPath>();

export function openForEditing(path: WsPath) {
  editOnOpen.add(path);
}

/**
 * One pane's header and its active tab's view: the file and its view-mode
 * switch, undo/redo, save/revert controls, History, and the conflict bar.
 */
export function PaneView(props: PaneViewProps) {
  const { pane, active, services, buffers, fatigue, dispatch, autoSave = true, notebookMode = false } = props;
  const tab = activeTab(pane);
  const content = tab?.content;
  const path = content?.type === 'file' ? content.path : null;
  const places = readingPlaces(services.workspaceId);
  const defaultView = useSyncExternalStore(places.subscribe, () => path ? places.defaultView(path) : undefined);
  const [readyTab, setReadyTab] = useState<string | null>(null);
  const buffer = useBuffer(buffers, path);
  const [preparingDocument, setPreparingDocument] = useState(false);
  const editDocument = async (choice: 'copy' | 'backup') => {
    if (!path || preparingDocument) return;
    setPreparingDocument(true);
    try {
      await props.onEditDocument(path, choice);
    } finally {
      setPreparingDocument(false);
    }
  };
  const editorHistory = useUndoRedo(tab?.id);
  const { treeHistory } = props;
  const contentRef = useRef<HTMLDivElement>(null);
  const focusEditor = useCallback(() => {
    const pane = contentRef.current;
    if (!pane) return;
    // If Tab arrives before a lazy editor mounts, the pane holds focus. Only
    // transfer it when ready if the user hasn't moved elsewhere by then.
    pane.focus({ preventScroll: true });
    const focus = getUndoRedo(tab?.id)?.focus;
    if (focus) focus();
    else pane.querySelector<HTMLElement>('.whiteboard, .nb-page, .kb-root, .note-scroll, .studio, iframe, audio, video')?.focus({ preventScroll: true });
  }, [tab?.id]);
  useImperativeHandle(props.focusEditor, () => focusEditor, [focusEditor]);
  const [conflict, setConflict] = useState<{ disk: FileStat | null } | null>(null);
  const collapsed = useSyncExternalStore(fatigue.subscribe, () => (path ? fatigue.isCollapsed(path) : false));
  const showMakeTask = useShows('showMakeTask');
  const showContext = useShows('showContextButton');

  useEffect(() => {
    setConflict(null);
    if (!path) return;
    const b = buffers.get(path);
    if (b?.state === 'conflict') setConflict({ disk: null });
    return buffers.subscribe(path, (event) => {
      if (event.type === 'conflict') setConflict({ disk: event.disk });
      if (event.type === 'changed' && event.buffer.state !== 'conflict') setConflict(null);
    });
  }, [buffers, path]);

  const onPainted = props.onPainted;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const focusEditorRef = useRef(focusEditor);
  focusEditorRef.current = focusEditor;
  const onReady = useCallback(() => {
    const currentTab = tabRef.current;
    if (!currentTab) return;
    setReadyTab(currentTab.id);
    if (contentRef.current === document.activeElement) focusEditorRef.current();
    onPainted(currentTab);
  }, [onPainted]);

  const switchView = useCallback((view: ViewMode) => tab && dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view }), [tab, pane.id, dispatch]);

  // Auto-open Obsidian-format Kanban `.md` files (`kanban-plugin:` frontmatter) in Kanban view, and notes
  // with a layout in Wiki or Docs, once per tab+path, while still letting the user switch that tab back.
  const engine = useContext(ThemeContext);
  const checkedKanbanRef = useRef(new Set<string>());
  useEffect(() => {
    if (!tab || content?.type !== 'file' || !buffer) return;
    if (fileKindOf(content.path) !== 'note') return;
    const key = `${tab.id}:${content.path}`;
    if (checkedKanbanRef.current.has(key)) return;
    checkedKanbanRef.current.add(key);
    if (editOnOpen.delete(content.path) || (content.view !== 'markdown' && !isLook(content.view))) return;
    if (isObsidianKanbanMarkdown(buffer.text)) dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view: 'kanban' });
    else if (content.view === 'markdown' && !defaultView && !engine?.settings()?.defaultViews?.[extensionOf(content.path) ?? '']) {
      const view = noteLayout(buffer.text);
      if (view) dispatch({ type: 'setView', pane: pane.id, tab: tab.id, view });
    }
  }, [tab, content, buffer, pane.id, dispatch, defaultView]);

  const bar = (isCollapsed: boolean) =>
    path &&
    conflict && <ConflictBar path={path} disk={conflict.disk} collapsed={isCollapsed} onResolve={(choice) => void buffers.resolveConflict(path, choice)} onExpand={() => fatigue.expand(path)} />;

  const allowedViews = path && content?.type === 'file' ? allowedViewsFor(path, buffer?.text, content.view) : [];
  const noteViews = path !== null && fileKindOf(path) === 'note' && allowedViews.some(isLook);
  const visibleViews = path && content?.type === 'file'
    ? visibleFileViews(props.settings, allowedViews, path, buffer?.text, content.view, defaultView,
      props.settings?.defaultViews?.[extensionOf(path) ?? '']) : [];
  const view = content?.type === 'file' ? content.view : undefined;
  const alternate = allowedViews.find((v) => v !== view);
  const waitsForPaint = content?.type === 'file' && needsBuffer(content.path, content.view);
  const isDirtyManual = !autoSave && buffer?.state === 'dirty' && path !== null;
  const toolsId = useId();
  const { ref: barRef, compact: tiny, narrow } = useCompactBar(52);
  const compact = tiny || props.zen;
  // Keep the current view on the strip even when it was chosen from More.
  const inMenu = (v: ViewMode) => compact || narrow || (v !== view && (v === 'print' || (noteViews && v === 'code')));
  const menuViews = visibleViews.filter(inMenu);
  const viewButtons = (views: readonly ViewMode[], label: string) =>
    path && visibleViews.length > 1 && views.length > 0 && (
      <span className="app-shell__views" role="group" aria-label={label}>
        {views.map(v => (
          <button key={v} type="button" className={`app-shell__view${v === view ? ' is-active' : ''}`}
            aria-pressed={v === view} data-testid={`view-${v}`} onClick={() => switchView(v)}>
            {viewLabelFor(path, v)}
          </button>
        ))}
      </span>
    );
  const [showFormatting, setShowFormatting] = useState(false);
  const actions = (
    <>
      {(treeHistory || editorHistory.available) && (
        <span className="app-shell__undo-group" role="group" aria-label="Undo and Redo">
          <button
            type="button"
            className="app-shell__icon"
            data-testid="pane-undo"
            disabled={treeHistory ? !treeHistory.undoLabel : !editorHistory.canUndo}
            title={treeHistory ? (treeHistory.undoLabel ? `Undo ${treeHistory.undoLabel} (${IS_MAC ? '⌘Z' : 'Ctrl+Z'})` : 'No file change to undo') : UNDO_HINT}
            aria-label="Undo"
            onMouseDown={e => e.preventDefault()}
            onClick={() => treeHistory ? treeHistory.undo() : getUndoRedo(tab?.id)?.undo()}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            className="app-shell__icon"
            data-testid="pane-redo"
            disabled={treeHistory ? !treeHistory.redoLabel : !editorHistory.canRedo}
            title={treeHistory ? (treeHistory.redoLabel ? `Redo ${treeHistory.redoLabel} (${IS_MAC ? '⌘⇧Z' : 'Ctrl+Shift+Z / Ctrl+Y'})` : 'No file change to redo') : REDO_HINT}
            aria-label="Redo"
            onMouseDown={e => e.preventDefault()}
            onClick={() => treeHistory ? treeHistory.redo() : getUndoRedo(tab?.id)?.redo()}
          >
            <Icon name="redo" />
          </button>
        </span>
      )}
      {showMakeTask && tab && canMakeTask(tab) && buffer && buffer.state !== 'readOnly' && (
        <button type="button" className="pane-action" aria-label="Make task" data-testid="make-task"
          title={`Create a linked task from the selection or view linked tasks (${props.registry?.bindingOf('makeTask') ?? ''})`}
          onMouseDown={(event) => event.preventDefault()} onClick={() => props.onMakeTask(tab)}>
          <Icon name="makeTask" /><span>Make task</span>
        </button>
      )}
      {showContext && content?.type === 'file' && buffer && content.view !== 'board' && (
        <button type="button" className="pane-action" aria-label="Context" data-testid="open-context"
          title="Preview and copy context" onClick={() => props.services.bundle({ kind: 'files', paths: [content.path] })}>
          <Icon name="context" /><span>Context</span>
        </button>
      )}
    </>
  );
  const headerTitle =
    !content ? 'No file open' : notebookMode && content.type === 'file' ? displayPageTitle(content.path) : titleOf(content);
  return (
    <>
      <div ref={barRef} className={`app-shell__header${notebookMode ? ' is-notebook' : ''}`}>
        {path && !notebookMode && <span className="pane-crumb"><Icon name="folder" />
          <span>{wsDirname(path) || props.workspaceLabel}</span><Icon name="down" />
        </span>}
        <span className="app-shell__title" title={path ?? undefined}>
          {headerTitle}
        </span>
        {collapsed && bar(true)}
        {!autoSave && content?.type === 'file' && buffer && buffer.state !== 'readOnly' && (
          <button
            type="button"
            className="app-shell__pill"
            data-testid="manual-save-badge"
            title="Manual Save mode — click to switch back to Auto-Save"
            onClick={props.onToggleAutoSave}
          >
            Manual
          </button>
        )}
        {buffer && <span className={`app-shell__state${isDirtyManual ? ' is-unsaved' : ''}`}>{stateLabel(buffer, autoSave)}</span>}
        {isDirtyManual && (
          <span className="app-shell__save-actions">
            <button
              type="button"
              className="app-shell__save-btn"
              data-testid="pane-save"
              title="Save file now (Mod+S)"
              onClick={() => void buffers.save(path)}
            >
              Save
            </button>
            <button
              type="button"
              className="app-shell__link"
              data-testid="pane-revert"
              title="Discard unsaved edits and revert to disk (keeps unsaved draft in History)"
              onClick={() => void buffers.revert(path)}
            >
              Revert
            </button>
          </span>
        )}
        {!compact && actions}
        {content?.type === 'history' && (
          <button
            type="button"
            className="app-shell__link"
            onClick={() => dispatch({ type: 'open', pane: pane.id, content: { type: 'file', path: content.path, view: places.defaultView(content.path) ?? preferredView(content.path, engine?.settings()?.defaultViews) } })}
          >
            Back to file
          </button>
        )}
        {notebookMode && tab && content && content.type !== 'file' && (
          <button
            type="button"
            className="app-shell__pill"
            data-testid="notebook-close-tool"
            title="Close and return to notebook"
            onClick={() => dispatch({ type: 'close', pane: pane.id, tab: tab.id })}
          >
            Done
          </button>
        )}
        {props.zen && content?.type === 'file' && (content.view === 'markdown' || content.view === 'rich') && (
          <button type="button" className="app-shell__icon zen-format" title="Formatting toolbar" aria-label="Formatting toolbar"
            aria-pressed={showFormatting} onMouseDown={(event) => event.preventDefault()} onClick={() => setShowFormatting((visible) => !visible)}>
            <Icon name="type" />
          </button>
        )}
        {viewButtons(visibleViews.filter(v => !inMenu(v)), 'View')}
        <button type="button" className="app-shell__icon pane-more" popoverTarget={toolsId} title="More pane actions" aria-label="More pane actions" onMouseDown={(e) => e.preventDefault()}>
          <Icon name="more" />
        </button>
        <div id={toolsId} className="pane-tools" popover="auto" role="group" aria-label="Pane actions"
          onClick={(event) => {
            if ((event.target as Element).closest('button') && event.currentTarget.matches(':popover-open')) event.currentTarget.hidePopover();
          }}>
          {compact && actions}
          {viewButtons(menuViews, 'More views')}
          {noteViews && content?.type === 'file' && (
            <label className="pane-default-view" title={defaultView === content.view
              ? 'Clear the default view for this file'
              : `Open this file in ${viewLabelFor(content.path, content.view)} by default${defaultView ? ' (currently ' + viewLabelFor(content.path, defaultView) + ')' : ''}`}>
              <input type="checkbox" data-testid="file-default-view" aria-label="Default view for this file"
                checked={defaultView === content.view}
                onChange={event => places.setDefaultView(content.path, event.currentTarget.checked ? content.view : undefined)} />
              <span>Default view for this file</span>
            </label>
          )}
          {!notebookMode && content?.type === 'file' && (
            <button type="button" className="pane-action" aria-label="History" title="History" data-testid="show-history" onClick={() => dispatch({ type: 'open', pane: pane.id, content: { type: 'history', path: content.path } })}>
              <Icon name="history" /><span>History</span>
            </button>
          )}
          {!notebookMode && !props.zen && (
            <span className="pane-splits">
              <button type="button" className="app-shell__icon" title="Split right" aria-label="Split right" onClick={() => dispatch({ type: 'split', pane: pane.id, edge: 'right' })}>
                <Icon name="rightSplit" /><span>Split right</span>
              </button>
              <button type="button" className="app-shell__icon" title="Split down" aria-label="Split down" onClick={() => dispatch({ type: 'split', pane: pane.id, edge: 'bottom' })}>
                <Icon name="downSplit" /><span>Split down</span>
              </button>
            </span>
          )}
        </div>
        <button type="button" className="app-shell__icon" title={props.zen ? 'Exit Zen mode' : 'Zen mode'} aria-pressed={props.zen} aria-label="Zen mode" onClick={() => dispatch({ type: 'toggleZen' })}>
          <Icon name={props.zen ? 'restore' : 'zen'} />
        </button>
      </div>
      {!collapsed && bar(false)}
      {path && waitsForPaint && buffer?.readOnlyReason === 'original' && (
        <div className="recovery-notice" data-testid="document-protection" role="status">
          <span><strong>Read-only preview.</strong> Saving can remove images, comments, formatting and tracked changes. A backup keeps the original file beside this one.</span>
          <button className="app-shell__button" disabled={preparingDocument} onClick={() => void editDocument('copy')}>Edit a copy</button>
          <button className="app-shell__link" disabled={preparingDocument} onClick={() => void editDocument('backup')}>Back up &amp; edit original</button>
        </div>
      )}
      <div
        ref={contentRef}
        tabIndex={-1}
        className="app-shell__content"
        data-hide-format={props.zen && !showFormatting ? true : undefined}
        data-testid={active ? 'pane-ready' : 'pane'}
        data-ready={waitsForPaint ? String(readyTab === tab?.id) : 'true'}
        data-path={path ?? ''}
      >
        <ViewBoundary
          key={JSON.stringify([tab?.id, path, view])}
          label={path && view ? viewLabelFor(path, view) + ' view' : 'this tab'}
          alternate={path && alternate ? { label: viewLabelFor(path, alternate), open: () => switchView(alternate) } : undefined}
          fallback={tab && path && view === 'code' && hasSourceBackup(path) && buffer && buffer.readOnlyReason !== 'binary' ? (
            <Suspense fallback={<div role="status">Opening text editor…</div>}>
              <SourceFallback path={path} viewKey={tab.id} buffers={buffers} autoFocus={props.focusTab === tab.id} onReady={onReady} />
            </Suspense>
          ) : undefined}
          onFailure={onReady}
        >
          {(!tab || content?.type === 'newTab') && props.empty}
          {/* Pages open their own document. Mount immediately so a title rename always has an input target. */}
          {tab && content?.type === 'file' && (content.view === 'page' || !needsBuffer(content.path, content.view) || props.bufferReady(tab)) && (
            <ViewRenderer
              key={tab.id}
              path={content.path}
              view={content.view}
              services={services}
              viewKey={tab.id}
              autoFocus={props.focusTab === tab.id}
              userOpened={props.isRestoredTab ? !props.isRestoredTab(tab.id) : props.focusTab === tab.id}
              onSwitchView={switchView}
              onReady={onReady}
            />
          )}
          {tab && content?.type === 'history' && (
            <Suspense fallback={null}>
              <HistoryView key={content.path} path={content.path} reviewDraft={props.draftReview === content.path} onRestore={(entry: HistoryEntry) => props.onRestore(content.path, entry.hash)} />
            </Suspense>
          )}
          {content?.type === 'deletedFiles' && (
            <Suspense fallback={null}>
              <DeletedFilesView onRestore={(file: DeletedFile) => props.onRestore(file.path, file.lastHash)} />
            </Suspense>
          )}
          {content?.type === 'brokenReferences' && (
            <Suspense fallback={null}>
              <BrokenReferencesView onOpen={(p) => services.open(p)} onRepair={props.onRepair} />
            </Suspense>
          )}
          {content?.type === 'settings' && (
            <Suspense fallback={null}>
              <SettingsView
                buffers={buffers}
                sessionId={props.sessionId}
                workspaceId={props.workspaceId}
                registry={props.registry}
                onOpenFile={(p) => services.open(p)}
                onRefreshTree={props.onRefreshTree}
              />
            </Suspense>
          )}
          {tab && content?.type === 'search' && (
            <Suspense fallback={null}>
              <SearchView
                workspaceId={props.workspaceId}
                hasUnsaved={buffers.unsavedPaths().length > 0}
                autoFocus={props.focusTab === tab.id}
                onOpen={(p, snippet) => {
                  if (snippet) requestReveal(p, snippet);
                  // A text match needs an editor that can reveal its exact offset.
                  services.open(p, snippet?.target?.kind === 'edge' ? 'board' : snippet && fileKindOf(p) === 'note' ? 'markdown' : undefined);
                }}
              />
            </Suspense>
          )}
          {tab && content?.type === 'terminal' && (
            <Suspense fallback={null}>
              <TerminalView key={content.id} session={props.terminals.session(content.id)} autoFocus={props.focusTab === tab.id} />
            </Suspense>
          )}
        </ViewBoundary>
      </div>
    </>
  );
}

export function titleOf(content: Tab['content']): string {
  switch (content.type) {
    case 'file':
      return content.path;
    case 'history':
      return `History: ${content.path}`;
    case 'deletedFiles':
      return 'Deleted Files';
    case 'brokenReferences':
      return 'Broken References';
    case 'settings':
      return 'Settings';
    case 'search':
      return 'Search';
    case 'terminal':
      return 'Terminal';
    case 'newTab':
      return 'New tab';
  }
}

function useBuffer(buffers: BufferStore, path: WsPath | null): FileBuffer | undefined {
  const [, force] = useState(0);
  useEffect(() => (path ? buffers.subscribe(path, () => force((n) => n + 1)) : undefined), [buffers, path]);
  return path ? buffers.get(path) : undefined;
}

function stateLabel(buffer: FileBuffer, autoSave: boolean): string {
  if (buffer.saveError) return 'Not saved';
  switch (buffer.state) {
    case 'dirty':
      return autoSave ? 'Saving…' : 'Unsaved';
    case 'saving':
      return 'Saving…';
    case 'conflict':
      return 'Not saved';
    case 'readOnly':
      return buffer.readOnlyReason === 'tooLarge' ? 'Read-only (too large)' : 'Read-only';
    default:
      return '';
  }
}
