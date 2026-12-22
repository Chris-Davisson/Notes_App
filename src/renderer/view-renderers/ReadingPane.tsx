import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import type { ViewRendererProps } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { fileKindOf } from '../../shared/file-kind';
import { joinNoteHistory, ReadingHistory } from '../markdown-view/note-history';
import { registerUndoRedo, undoKeys } from './undo-redo';

const MarkdownView = lazy(() => import('../markdown-view/MarkdownView').then(m => ({ default: m.MarkdownView })));

export interface ReadingProps {
  source: string;
  editing: boolean;
  onEdit?(): void;
}

/** Print and the Markdown editors on this file share one undo history.
 * `viewKey` is absent while the lower editor answers this tab's Undo. */
function useNoteHistory(path: WsPath, buffers: BufferStore, viewKey: string | undefined) {
  const readOnly = useSyncExternalStore(cb => buffers.subscribe(path, cb), () => buffers.get(path)?.state === 'readOnly');
  const peer = useRef<ReadingHistory | null>(null);
  const [listeners] = useState(() => new Set<() => void>());
  const [controller] = useState(() => ({
    canUndo: () => peer.current?.canUndo() ?? false,
    canRedo: () => peer.current?.canRedo() ?? false,
    undo: () => peer.current?.undo() ?? false,
    redo: () => peer.current?.redo() ?? false,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  }));
  useEffect(() => {
    const buffer = buffers.get(path);
    if (readOnly || !buffer || fileKindOf(path) !== 'note') return;
    const notify = () => listeners.forEach(fn => fn());
    const joined = joinNoteHistory(buffers, path, seed =>
      new ReadingHistory(buffer.text, buffer.eol, seed, text => buffers.edit(path, text, 'user'), notify));
    peer.current = joined.peer;
    notify();
    return () => {
      peer.current = null;
      joined.leave();
      notify();
    };
  }, [buffers, path, readOnly, listeners]);
  useEffect(() => registerUndoRedo(viewKey, controller), [viewKey, controller]);
  return controller;
}

/** The text the page shows. Typing below it, or in another pane, comes first.
 * A page that takes longer than a frame to rebuild waits for a pause. */
function usePageText(path: WsPath, buffers: BufferStore) {
  const read = () => buffers.get(path)?.text ?? '';
  const [text, setText] = useState(read);
  const shown = useRef(text);
  const cost = useRef(Infinity);
  const show = useCallback(() => {
    const next = read();
    if (next === shown.current) return;
    shown.current = next;
    const start = performance.now();
    flushSync(() => setText(next));
    cost.current = performance.now() - start;
  }, [buffers, path]);
  useEffect(() => {
    let timer = 0;
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(show, cost.current > behavior('readingPageFrameMs') ? behavior('readingPagePauseMs') : 0);
    };
    changed();
    const stop = buffers.subscribe(path, changed);
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [buffers, path, show]);
  return [text, show] as const;
}

/** Reader and Wiki follow the buffer without registering an editor or undo controller. */
type PaneProps = ViewRendererProps & { children(props: ReadingProps): ReactNode };
export function ReadingPane(props: PaneProps) {
  const [source, show] = usePageText(props.path, props.services.buffers);
  if (props.view === 'print') return <PrintPane {...props} source={source} show={show} />;
  return <div className="reading-pane" onPointerDownCapture={show} onKeyDownCapture={show}>
    {props.children({ source, editing: false })}
  </div>;
}

function PrintPane({ path, services, viewKey, onSwitchView, children, source, show }: PaneProps & { source: string; show(): void }) {
  const { buffers } = services;
  const root = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<{ line: number } | null>(null);
  const history = useNoteHistory(path, buffers, request ? undefined : viewKey);
  const done = () => {
    setRequest(null);
    root.current?.querySelector<HTMLElement>('.note-scroll')?.focus({ preventScroll: true });
  };
  const open = (target?: HTMLElement) => {
    if (buffers.get(path)?.state === 'readOnly' || fileKindOf(path) !== 'note') return;
    const line = Number(target?.dataset.sourceLine ?? target?.dataset.fieldLine ?? 1);
    setRequest({ line });
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest' }));
  };
  const onEdit = () => {
    if (fileKindOf(path) !== 'note') return onSwitchView('code');
    const pane = root.current!;
    const top = pane.querySelector('.note-scroll')!.getBoundingClientRect().top;
    const blocks = [...pane.querySelectorAll<HTMLElement>('[data-prose] [data-source-line]')];
    open(blocks.find(el => el.getBoundingClientRect().bottom > top) ?? blocks[0]);
  };
  /** Bring a waiting page up to date before a click or key acts on it. */
  const catchUp = (e: { target: EventTarget }) => {
    if (!(e.target as Element).closest('.reading-editor')) show();
  };
  return (
    <div className="reading-pane" ref={root} onPointerDownCapture={catchUp} onKeyDownCapture={catchUp}
      onKeyDown={request ? undefined : e => undoKeys(e, history.undo, history.redo)}
      onDoubleClick={e => {
        const el = e.target as Element;
        if (el.closest('button, a, [role=link], input, textarea, .reading-editor, .note img, .note-preview')) return;
        const block = el.closest<HTMLElement>('[data-source-line], [data-field]');
        if (block && root.current?.contains(block)) open(block);
      }}>
      {children({ source, editing: Boolean(request), onEdit })}
      {request && (
        <section className="reading-editor" aria-label="Edit note" data-testid="reading-editor">
          <Suspense fallback={null}>
            <MarkdownView path={path} services={services} viewKey={viewKey} autoFocus reading={request} onDone={done} />
          </Suspense>
        </section>
      )}
    </div>
  );
}
