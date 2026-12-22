import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';

/** The text the page shows. Prioritize typing in other panes.
 * A page that takes longer than a frame to rebuild waits for a pause. */
export function usePageText(path: WsPath, buffers: BufferStore) {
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
