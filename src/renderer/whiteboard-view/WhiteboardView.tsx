import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { CanvasDocument, CanvasDocumentSnapshot } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardViewProps } from '../../contracts/views';
import { behavior } from '../../shared/config';
import { createCanvasDocument } from '../canvas-document';
import { api } from '../ipc';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import type { Preview } from './context';
import type { Viewport } from './geometry';
import { InfiniteCanvas } from './InfiniteCanvas';
import '../rich-editor/rich-doc.css';
import './whiteboard-view.css';

/** Per board, in workspace app state: where the board was last looked at. */
const viewportKey = (path: WsPath) => `whiteboard.viewport:${path}`;

const LOADING: CanvasDocumentSnapshot = { status: 'loading', data: { nodes: [], edges: [] }, readOnly: false, canUndo: false, canRedo: false, version: 0 };
const noSubscribe = () => () => {};

const isViewport = (v: unknown): v is Viewport =>
  typeof v === 'object' && v !== null && ['x', 'y', 'zoom'].every((k) => Number.isFinite((v as Record<string, unknown>)[k])) && (v as Viewport).zoom > 0;

/**
 * Block: whiteboard-view (renderer). A `.canvas` file as a board: the
 * canvas-document over its buffer, and the ported infinite canvas drawing it.
 */
export const WhiteboardView = memo(function WhiteboardView({ path, buffers, workspaceId, files, viewKey, autoFocus, onOpen, onBundle, createNote, renderCardEditor, renderTextEditor, renderPage, renderArticle, colorizeCode, onReady }: WhiteboardViewProps) {
  // The effect owns the document, so StrictMode's double mount disposes the first one.
  const [doc, setDoc] = useState<CanvasDocument | null>(null);
  useEffect(() => {
    const d = createCanvasDocument({ path, buffers });
    setDoc(d);
    const releaseUndoRedo = registerUndoRedo(viewKey, {
      canUndo: () => d.snapshot().canUndo,
      canRedo: () => d.snapshot().canRedo,
      undo: () => {
        if (!d.snapshot().canUndo) return false;
        d.undo();
        return true;
      },
      redo: () => {
        if (!d.snapshot().canRedo) return false;
        d.redo();
        return true;
      },
      subscribe: d.subscribe,
    });
    return () => {
      releaseUndoRedo();
      d.dispose();
    };
  }, [path, buffers, viewKey]);
  const snap = useSyncExternalStore(doc?.subscribe ?? noSubscribe, () => doc?.snapshot() ?? LOADING);

  const [saved, setSaved] = useState<Viewport | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void api.invoke('appState:get', workspaceId, viewportKey(path)).then((v) => live && setSaved(isViewport(v) ? v : null));
    return () => {
      live = false;
    };
  }, [workspaceId, path]);

  const saveViewport = useCallback((vp: Viewport) => void api.invoke('appState:set', workspaceId, viewportKey(path), vp), [workspaceId, path]);
  const readPreview = useCallback(async (file: WsPath): Promise<Preview> => {
    const r = await api.invoke('fs:readPreview', file, behavior('cardPreviewBytes'));
    return r.ok ? { ok: true, text: r.text, truncated: r.truncated } : { ok: false, reason: r.reason };
  }, []);

  const pdfPages = useCallback(async (file: WsPath) => {
    const r = await api.invoke('fs:pdfPages', file);
    return r.ok ? r.pages : null;
  }, []);

  const outgoingTargets = useCallback(async (file: WsPath) => {
    const refs = await api.invoke('refs:outgoing', file);
    return refs.flatMap((r) => (r.target ? [r.target] : []));
  }, []);

  const mountInlineWeb = useCallback((html: string) => api.invoke('web:mountInline', html), []);
  const unmountInlineWeb = useCallback((token: string) => api.invoke('web:unmount', token), []);

  // A board that cannot be drawn still counts as shown.
  useEffect(() => {
    if (snap.status === 'invalid' || snap.status === 'error') onReady();
  }, [snap.status, onReady]);

  if (!doc || snap.status === 'loading' || saved === undefined) return <div className="whiteboard whiteboard--message" data-testid="whiteboard-loading" />;
  if (snap.status !== 'ready') {
    return (
      <div className="whiteboard whiteboard--message" data-testid="whiteboard-invalid">
        <p>{snap.status === 'invalid' ? 'This file is not a board JSON Canvas can read.' : 'This board could not be opened.'}</p>
        {snap.error && <p className="whiteboard__detail">{snap.error}</p>}
        <p>Fix it as text from the pane header, or undo the change in History.</p>
      </div>
    );
  }
  return (
    <InfiniteCanvas
      key={path}
      doc={doc}
      data={snap.data}
      readOnly={snap.readOnly}
      canUndo={snap.canUndo}
      canRedo={snap.canRedo}
      path={path}
      workspaceId={workspaceId}
      files={files}
      initialViewport={saved}
      autoFocus={autoFocus}
      onOpen={onOpen}
      onBundle={onBundle}
      createNote={createNote}
      renderCardEditor={renderCardEditor}
      renderTextEditor={renderTextEditor}
      renderPage={renderPage}
      renderArticle={renderArticle}
      colorizeCode={colorizeCode}
      readPreview={readPreview}
      pdfPages={pdfPages}
      mountInlineWeb={mountInlineWeb}
      unmountInlineWeb={unmountInlineWeb}
      outgoingTargets={outgoingTargets}
      saveViewport={saveViewport}
      onReady={onReady}
    />
  );
});
