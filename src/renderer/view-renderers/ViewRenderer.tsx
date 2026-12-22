import { lazy, Suspense, useCallback } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewMode, ViewRendererProps } from '../../contracts/view-renderers';
import { LiveWebView } from '../web-view/LiveWebView';
import { MediaView } from './MediaView';
import './view-renderers.css';

const HexBinaryStudio = lazy(() => import('./BinaryStudios').then((m) => ({ default: m.HexBinaryStudio })));

/** Monaco, the Markdown editor, the rich editor and the board load on first use, each its own chunk (`coldStart`). */
const loaders = {
  markdown: () => import('../markdown-view/MarkdownView'),
  code: () => import('../code-view/CodeView'),
  rich: () => import('../rich-editor/RichNoteView'),
  board: () => import('../whiteboard-view/WhiteboardView'),
  page: () => import('../whiteboard-view/NotebookPageView'),
  kanban: () => import('./KanbanView'),
  reader: () => import('../reader-view/ReaderView'),
  article: () => import('../article-view/ArticleView'),
  reading: () => import('./ReadingPane'),
  monaco: () => import('../code-view/monaco'),
};
/** Board code cards colour through Monaco, loaded with the first one (Phase 5 decision 32). */
const colorizeCode = (path: WsPath, text: string) => loaders.monaco().then((m) => m.colorizeLines(text, path));
const CodeView = lazy(() => loaders.code().then((m) => ({ default: m.CodeView })));
const MarkdownView = lazy(() => loaders.markdown().then((m) => ({ default: m.MarkdownView })));
const RichNoteView = lazy(() => loaders.rich().then((m) => ({ default: m.RichNoteView })));
const WhiteboardView = lazy(() => loaders.board().then((m) => ({ default: m.WhiteboardView })));
const NotebookPageView = lazy(() => loaders.page().then((m) => ({ default: m.NotebookPageView })));
const KanbanView = lazy(() => loaders.kanban().then((m) => ({ default: m.KanbanView })));
const ReadingPane = lazy(() => loaders.reading().then((m) => ({ default: m.ReadingPane })));
const ReaderView = lazy(() => loaders.reader().then((m) => ({ default: m.ReaderView })));
const ArticleView = lazy(() => loaders.article().then((m) => ({ default: m.ArticleView })));
const ArticleCard = lazy(() => import('../article-view/ArticleCard').then((m) => ({ default: m.ArticleCard })));

/** Starts loading a view's chunk early (the restored session's views, while the tree lists); the rich view also starts its worker. */
export function preloadView(view: ViewMode): Promise<unknown> {
  if (view === 'rich') return Promise.all([loaders.rich(), import('../rich-editor/worker-client').then((m) => m.warmWorker())]);
  if (view === 'markdown') return loaders.markdown();
  if (view === 'page') return loaders.page();
  if (view === 'kanban') return loaders.kanban();
  if (view === 'reader') return Promise.all([loaders.reader(), loaders.reading()]);
  if (view === 'article') return Promise.all([loaders.article(), loaders.reading()]);
  return view === 'board' ? loaders.board() : view === 'code' ? loaders.code() : Promise.resolve();
}

/**
 * Block: view-renderers (renderer). Renders `(path, view)`. Text views expect
 * the pane to hold the file's buffer before they mount (`needsBuffer`). Binary
 * files opened in a text view seamlessly fall through to the Universal Hex &
 * Binary Inspector instead of a dead placeholder.
 */
export function ViewRenderer(props: ViewRendererProps) {
  const { path, view, services, viewKey, autoFocus, onReady } = props;
  const binary =
    (view === 'code' || view === 'markdown' || view === 'rich' || view === 'kanban' || view === 'article' || view === 'reader') &&
    services.buffers.get(path)?.readOnlyReason === 'binary';
  // A board's live HTML card (Phase 5 decision 30): the same Live Web frame, unfocused; nothing waits on it.
  const { buffers } = services;
  const renderPage = useCallback(
    (page: WsPath) => <LiveWebView path={page} buffers={buffers} autoFocus={false} card onOpenFile={services.open} onReady={noop} />,
    [buffers, services.open],
  );
  const renderArticle = useCallback(
    (note: WsPath, text: string) => (
      <Suspense fallback={null}>
        <ArticleCard path={note} text={text} workspaceId={services.workspaceId} files={services.files} />
      </Suspense>
    ),
    [services.workspaceId, services.files],
  );

  switch (view) {
    case 'markdown':
      return binary ? (
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} onReady={onReady} />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <MarkdownView key={`${viewKey}:${path}`} path={path} services={services} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'rich':
      return binary ? (
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} onReady={onReady} />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <RichNoteView key={`${viewKey}:${path}`} path={path} services={services} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'code':
      return binary ? (
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} onReady={onReady} />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <CodeView key={`${viewKey}:${path}`} path={path} buffers={services.buffers} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'board':
      return (
        <Suspense fallback={null}>
          <WhiteboardView
            key={path}
            path={path}
            buffers={services.buffers}
            workspaceId={services.workspaceId}
            files={services.files}
            viewKey={viewKey}
            autoFocus={autoFocus}
            onOpen={(p) => services.open(p)}
            onBundle={(nodeIds) => services.bundle({ kind: 'board', path, nodeIds })}
            createNote={services.createNote}
            onRename={services.renameFile ? (newName) => services.renameFile!(path, newName) : undefined}
            renderCardEditor={services.renderCardEditor}
            renderTextEditor={services.renderTextEditor}
            renderPage={renderPage}
            renderArticle={renderArticle}
            colorizeCode={colorizeCode}
            onReady={onReady}
          />
        </Suspense>
      );
    case 'page':
      return (
        <Suspense fallback={null}>
          <NotebookPageView
            key={path}
            path={path}
            buffers={services.buffers}
            workspaceId={services.workspaceId}
            files={services.files}
            viewKey={viewKey}
            autoFocus={autoFocus}
            onOpen={(p) => services.open(p)}
            onBundle={(nodeIds) => services.bundle({ kind: 'board', path, nodeIds })}
            createNote={services.createNote}
            onRename={services.renameFile ? (newName) => services.renameFile!(path, newName) : undefined}
            renderCardEditor={services.renderCardEditor}
            renderTextEditor={services.renderTextEditor}
            renderPage={renderPage}
            renderArticle={renderArticle}
            colorizeCode={colorizeCode}
            onReady={onReady}
          />
        </Suspense>
      );
    case 'kanban':
      return binary ? (
        <Suspense fallback={null}>
          <HexBinaryStudio path={path} onReady={onReady} />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <KanbanView key={`${viewKey}:${path}`} path={path} services={services} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'reader':
    case 'article':
      return (
        <Suspense fallback={null}>
          {binary ? <HexBinaryStudio path={path} onReady={onReady} /> : <ReadingPane key={`${viewKey}:${path}:${view}`} {...props}>
            {reading => view === 'reader' ? <ReaderView {...props} {...reading} /> : <ArticleView {...props} {...reading} />}
          </ReadingPane>}
        </Suspense>
      );
    case 'media':
      return <MediaView key={path} autoFocus={autoFocus} {...(props.userOpened !== undefined ? { userOpened: props.userOpened } : {})} path={path} services={services} viewKey={viewKey} onReady={onReady} />;
    case 'web':
      return <LiveWebView key={`${viewKey}:${path}`} path={path} buffers={services.buffers} autoFocus={autoFocus} onOpenFile={services.open} onReady={onReady} />;
  }
}

const noop = () => {};
