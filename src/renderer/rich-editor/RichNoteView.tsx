import { editorHistory, historySlot } from '../buffer-store/editor-history';
import { TextSelection } from 'prosemirror-state';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { MdFrontmatter } from '../../contracts/md-bridge';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { NormalizationBar } from '../conflict-bar/NormalizationBar';
import { openExternal, type RichContext } from './context';
import { formatHandlerForAdapter, setActiveFormatHandler } from '../view-renderers/active-format';
import { FormatToolbar, type FormatAdapter } from '../view-renderers/FormatToolbar';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import { richAdapter } from './format';
import { holdRichCommands } from './palette';
import { type Held, type RichHistory, RichSurface } from './surface';

const richHistory = historySlot<RichHistory>('rich');
import './rich-editor.css';

const CodeView = lazy(() => import('../code-view/CodeView').then((m) => ({ default: m.CodeView })));

/** Files whose text failed the semantic gate, so reopening them goes straight to Raw while the text is the same. */
const fallbacks = new Map<string, { text: string; detail: string }>();
/** Per tab: cursor and scroll, restored when the tab is shown again. */
const places = new Map<string, { anchor: number; head: number; scrollTop: number }>();

let surfaces = 0;

export interface RichNoteViewProps {
  path: WsPath;
  services: ViewServices;
  viewKey?: string;
  autoFocus: boolean;
  onReady?(): void;
}

/**
 * Block: rich-editor. The Rich Note View (`view: 'rich'`) for `.md`, on the
 * file's buffer (VISION Clarification 1); switchable since Phase 8. The pane
 * holds the buffer before this mounts.
 */
export function RichNoteView({ path, services, viewKey, autoFocus, onReady }: RichNoteViewProps) {
  const { buffers } = services;
  const host = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<RichSurface | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [frontmatter, setFrontmatter] = useState<MdFrontmatter | null>(null);
  const initial = buffers.get(path);
  const known = fallbacks.get(path);
  const [fallback, setFallback] = useState<string | null>(known && initial && known.text === initial.text ? known.detail : null);
  const preview = initial?.readOnlyReason === 'original';
  const readOnly = initial?.state === 'readOnly' && !preview;
  const [format, setFormat] = useState<FormatAdapter | null>(null);

  useEffect(() => {
    if (fallback !== null || readOnly || !host.current) return;
    const buffer = buffers.get(path);
    if (!buffer) return;
    const kind = /\.txt$/i.test(path) ? 'txt' : 'md';
    const ctx: RichContext = {
      basePath: path,
      workspaceId: services.workspaceId,
      files: services.files,
      definitions: () => ({}),
      open: (p) => services.open(p),
      openExternal,
    };
    const undoListeners = new Set<() => void>();
    const formatListeners = new Set<() => void>();
    let adapter: FormatAdapter | null = null;
    let releaseFormat: (() => void) | null = null;
    const surface = new RichSurface({
      previousHistory: preview ? undefined : richHistory.take(buffers, path, buffer.text),
      historyLimit: () => editorHistory(buffers).limit,
      onHistory: preview ? undefined : (text, snapshot) => richHistory.save(buffers, path, text, snapshot, snapshot.bytes + text.length * 2),
      host: host.current,
      kind,
      key: `note:${++surfaces}:${path}`,
      text: buffer.text,
      eol: buffer.eol,
      ctx,
      saveDebounceMs: behavior('richSaveDebounceMs'),
      autoFocus,
      readOnly: preview,
      onText: (text) => buffers.edit(path, text, 'user'),
      onHeld: setHeld,
      onGateFailed: (detail) => {
        fallbacks.set(path, { text: buffers.get(path)?.text ?? '', detail });
        setFallback(detail);
      },
      onFrontmatter: setFrontmatter,
      onFocusChange: (focused) => {
        if (focused && adapter) {
          releaseFormat?.();
          releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
        }
      },
      onStateChange: () => {
        undoListeners.forEach((fn) => fn());
        formatListeners.forEach((fn) => fn());
      },
      onPainted: () => {
        const place = viewKey ? places.get(viewKey) : undefined;
        const view = surface.editorView();
        if (place && view) {
          const max = view.state.doc.content.size;
          try {
            const { doc } = view.state;
            view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(Math.min(place.anchor, max)), doc.resolve(Math.min(place.head, max)))).setMeta('addToHistory', false));
          } catch {
            // The document changed under the saved place; keep the start.
          }
          if (scroller.current) scroller.current.scrollTop = place.scrollTop;
        }
        onReady?.();
      },
    });
    surfaceRef.current = surface;
    // `.txt` is plain text: no formatting bar.
    if (kind === 'md' && !preview) {
      adapter = richAdapter(surface, formatListeners);
      setFormat(adapter);
      releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
    }
    const releaseCommands = holdRichCommands(services);
    const releaseUndoRedo = registerUndoRedo(viewKey, {
      focus: () => surface.focus(),
      canUndo: () => surface.canUndo(),
      canRedo: () => surface.canRedo(),
      undo: () => surface.undo(),
      redo: () => surface.redo(),
      subscribe: (cb) => {
        undoListeners.add(cb);
        return () => undoListeners.delete(cb);
      },
    });
    const unsubscribe = buffers.subscribe(path, (event) => {
      if (event.type === 'reloaded') surface.setText(event.newContent, buffers.get(path)?.eol ?? 'lf');
      else if (event.type === 'changed') surface.setText(event.buffer.text, event.buffer.eol);
    });
    const removeFlusher = buffers.addFlusher(path, {
      pending: () => surface.pending() || surface.heldSave() !== null,
      hasUnstoredEdits: () => surface.pending(),
      flush: async () => {
        await surface.flush();
        const h = surface.heldSave();
        // A held whole-file save is never written unseen; History keeps it as unsaved text.
        if (h) await services.recordUnsaved(path, h.text);
      },
    });
    void surface.start().catch((error: unknown) => {
      console.error(`rich-editor: cannot open ${path}`, error);
      setFallback(error instanceof Error ? error.message : String(error));
    });
    return () => {
      const view = surface.editorView();
      if (viewKey && view) places.set(viewKey, { anchor: view.state.selection.anchor, head: view.state.selection.head, scrollTop: scroller.current?.scrollTop ?? 0 });
      releaseFormat?.();
      releaseUndoRedo();
      unsubscribe();
      releaseCommands();
      surfaceRef.current = null;
      setFormat(null);
      void surface.close().finally(removeFlusher);
    };
    // The surface is created once per path; the props it reads are stable for a tab.
  }, [path, fallback, readOnly, preview]);

  if (fallback !== null || readOnly) {
    return (
      <div className="rich-note rich-note--raw">
        {fallback !== null && (
          <div className="rich-note__banner" role="status" data-testid="raw-fallback">
            This note uses Markdown the rich editor cannot show without losing it, so it opens as source. <span className="rich-note__detail">{fallback}</span>
          </div>
        )}
        <Suspense fallback={null}>
          <CodeView path={path} buffers={buffers} {...(viewKey ? { viewKey } : {})} autoFocus={autoFocus} {...(onReady ? { onReady } : {})} />
        </Suspense>
      </div>
    );
  }

  const buffer = buffers.get(path);
  return (
    <div className="rich-note">
      {held && buffer && (
        <NormalizationBar
          reason={held.reason}
          before={buffer.text}
          after={held.text}
          onSave={() => void surfaceRef.current?.acceptHeld()}
          onKeepEditing={() => surfaceRef.current?.dismissHeld()}
        />
      )}
      {format && <FormatToolbar adapter={format} />}
      <div ref={scroller} className="rich-note__scroll" data-testid="rich-note">
        {frontmatter && (
          <details className="rich-note__frontmatter" data-testid="rich-frontmatter">
            <summary>Properties</summary>
            <pre>{frontmatter.value}</pre>
          </details>
        )}
        <div ref={host} className="rich-note__host" />
      </div>
    </div>
  );
}
