import { lazy, Suspense, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ViewRendererProps } from '../../contracts/view-renderers';
import { passageAt, type Passage } from './passage';
import { useBufferUndoRedo } from './undo-redo';

const InlineEditor = lazy(() => import('../markdown-view/InlineEditor').then(m => ({ default: m.InlineEditor })));
const selectable = '[data-end-line], [data-field]';

export interface ReadingProps {
  source: string;
  editing: boolean;
  onEdit(): void;
}

export interface ActivePassage extends Passage {
  source: string;
  target: HTMLElement;
  point?: { x: number; y: number };
  id: number;
}

/** The editor owns its block until Done. Keep the rest of the page stable even
 * while typing incomplete Markdown. Every keystroke goes to the file buffer. */
export function ReadingPane({ path, services, viewKey, children }: ViewRendererProps & { children(props: ReadingProps): ReactNode }) {
  const { buffers } = services;
  const live = useSyncExternalStore(cb => buffers.subscribe(path, cb), () => buffers.get(path)?.text ?? '');
  const root = useRef<HTMLDivElement>(null);
  const serial = useRef(0);
  const [active, setActive] = useState<ActivePassage | null>(null);
  const history = useBufferUndoRedo(path, buffers, viewKey);
  const done = () => {
    setActive(null);
    root.current?.querySelector<HTMLElement>('.reader-scroll, .article')?.focus({ preventScroll: true });
  };

  const begin = (target: HTMLElement, point?: { x: number; y: number }) => {
    const file = buffers.get(path);
    if (!file || file.state === 'readOnly') return;
    if (active) {
      // A previous passage may have gained or lost lines. Reacquire this
      // element by its new source location after the page has been rebuilt.
      const { sourceLine, field } = target.dataset;
      const line = Number(sourceLine);
      const previous = active.before.split('\n').length;
      const delta = file.text.split('\n').length - active.source.split('\n').length;
      flushSync(() => setActive(null));
      const updated = field
        ? root.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(field)}"]`)
        : root.current?.querySelector<HTMLElement>(`[data-end-line][data-source-line="${line > previous ? line + delta : line}"]`);
      if (!updated) return;
      target = updated;
    }
    const range = passageAt(file.text, target.dataset, target.textContent ?? '');
    if (!range) return;
    history.separateUndoGroup();
    setActive({ ...range, target, source: file.text, id: ++serial.current, ...(point ? { point } : {}) });
  };
  const onEdit = () => {
    const pane = root.current!;
    const top = pane.querySelector('.reader-scroll, .article')!.getBoundingClientRect().top;
    const blocks = [...pane.querySelectorAll<HTMLElement>('[data-prose] [data-end-line], .article__body [data-end-line], [data-field="empty"]')];
    const first = blocks.find(el => el.getBoundingClientRect().bottom > top) ?? blocks[0] ?? pane.querySelector<HTMLElement>('[data-field="title"]');
    if (first) begin(first);
  };
  const pick = (e: MouseEvent) => {
    const el = e.target as Element;
    if (el.closest('button, a, [role=link], input, textarea, .inline-passage, .reading-tools, img, .reader-preview')) return;
    const block = el.closest<HTMLElement>(selectable);
    if (!block || !root.current?.contains(block)) return;
    const bounds = block.getBoundingClientRect();
    begin(block, { x: e.clientX - bounds.left, y: e.clientY - bounds.top });
  };
  return (
    <div className="reading-pane" ref={root}
      onDoubleClick={active ? undefined : pick}
      onClick={active ? pick : undefined}
      onKeyDownCapture={e => {
        if ((e.target as Element).closest('input, textarea') || e.nativeEvent.isComposing) return;
        if (active && e.key === 'Escape' && !root.current?.querySelector('.cm-tooltip-autocomplete, dialog[open]')) {
          e.preventDefault();
          e.stopPropagation();
          done();
        } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || (e.ctrlKey && e.key.toLowerCase() === 'y'))) {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey || e.key.toLowerCase() === 'y') history.redo(); else history.undo();
        }
      }}>
      {active && <Suspense fallback={null}>
        <InlineEditor key={active.id} passage={active} path={path} services={services} commit={history.commitEdit} done={done} />
      </Suspense>}
      {children({ source: active?.source ?? live, editing: Boolean(active), onEdit })}
    </div>
  );
}
