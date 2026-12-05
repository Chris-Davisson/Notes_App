import { lazy, Suspense, useCallback, useEffect } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewMode, ViewRendererProps } from '../../contracts/view-renderers';
import { LiveWebView } from '../web-view/LiveWebView';
import { MediaView } from './MediaView';
import './view-renderers.css';

/** Monaco, the Markdown editor, the rich editor and the board load on first use, each its own chunk (`coldStart`). */
const loaders = {
  markdown: () => import('../markdown-view/MarkdownView'),
  code: () => import('../code-view/CodeView'),
  rich: () => import('../rich-editor/RichNoteView'),
  board: () => import('../whiteboard-view/WhiteboardView'),
  monaco: () => import('../code-view/monaco'),
};
/** Board code cards colour through Monaco, loaded with the first one (Phase 5 decision 32). */
const colorizeCode = (path: WsPath, text: string) => loaders.monaco().then((m) => m.colorizeLines(text, path));
const CodeView = lazy(() => loaders.code().then((m) => ({ default: m.CodeView })));
const MarkdownView = lazy(() => loaders.markdown().then((m) => ({ default: m.MarkdownView })));
const RichNoteView = lazy(() => loaders.rich().then((m) => ({ default: m.RichNoteView })));
const WhiteboardView = lazy(() => loaders.board().then((m) => ({ default: m.WhiteboardView })));

/** Starts loading a view's chunk early (the restored session's views, while the tree lists); the rich view also starts its worker. */
export function preloadView(view: ViewMode): Promise<unknown> {
  if (view === 'rich') return Promise.all([loaders.rich(), import('../rich-editor/worker-client').then((m) => m.warmWorker())]);
  if (view === 'markdown') return loaders.markdown();
  return view === 'board' ? loaders.board() : view === 'code' ? loaders.code() : Promise.resolve();
}

/**
 * Block: view-renderers (renderer). Renders `(path, view)`. Text views expect
 * the pane to hold the file's buffer before they mount (`needsBuffer`).
 */
export function ViewRenderer(props: ViewRendererProps) {
  const { path, view, services, viewKey, autoFocus, onReady } = props;
  const binary = (view === 'code' || view === 'markdown' || view === 'rich') && services.buffers.get(path)?.readOnlyReason === 'binary';
  // A board's live HTML card (Phase 5 decision 30): the same Live Web frame, unfocused; nothing waits on it.
  const { buffers } = services;
  const renderPage = useCallback((page: WsPath) => <LiveWebView path={page} buffers={buffers} autoFocus={false} onReady={noop} />, [buffers]);

  switch (view) {
    case 'markdown':
      return binary ? (
        <Message text="Binary file: no view for it." onReady={onReady} />
      ) : (
        <Suspense fallback={null}>
          <MarkdownView key={`${viewKey}:${path}`} path={path} services={services} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'rich':
      return binary ? (
        <Message text="Binary file: no view for it." onReady={onReady} />
      ) : (
        <Suspense fallback={null}>
          <RichNoteView key={`${viewKey}:${path}`} path={path} services={services} viewKey={viewKey} autoFocus={autoFocus} onReady={onReady} />
        </Suspense>
      );
    case 'code':
      return binary ? (
        <Message text="Binary file: no view for it." onReady={onReady} />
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
            autoFocus={autoFocus}
            onOpen={(p) => services.open(p)}
            onBundle={(nodeIds) => services.bundle({ kind: 'board', path, nodeIds })}
            createNote={services.createNote}
            renderCardEditor={services.renderCardEditor}
            renderTextEditor={services.renderTextEditor}
            renderPage={renderPage}
            colorizeCode={colorizeCode}
            onReady={onReady}
          />
        </Suspense>
      );
    case 'media':
      return <MediaView path={path} services={services} onReady={onReady} />;
    case 'web':
      return <LiveWebView key={`${viewKey}:${path}`} path={path} buffers={services.buffers} autoFocus={autoFocus} onReady={onReady} />;
  }
}

const noop = () => {};

function Message({ text, onReady, children }: { text: string; onReady(): void; children?: React.ReactNode }) {
  useEffect(() => onReady(), [onReady]);
  return (
    <div className="view-message">
      <span>{text}</span>
      {children}
    </div>
  );
}
