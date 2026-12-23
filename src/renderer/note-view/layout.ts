import { useLayoutEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ReadingPlaces, ReadingSpot } from '../view-renderers/reading-places';
import { jumpTo } from './navigate';

/** Align a group with its paragraph, pushing subsequent groups down as needed.
 * CSS returns them to normal flow when a pane loses its outer margins. */
function arrange(page: HTMLElement) {
  const margins = [...page.querySelectorAll<HTMLElement>('.note-margin')];
  const wide = margins.length && getComputedStyle(margins[0]!).position === 'absolute';
  let bottom = 0;
  if (wide) {
    const positions = margins.map(el => {
      const top = Math.max(bottom, el.parentElement!.offsetTop);
      bottom = top + el.offsetHeight;
      return top;
    });
    // A table may borrow the right margin unless an earlier note extends into it.
    const wideBlocks = [...page.querySelectorAll<HTMLElement>('.note-wide')];
    const ends = margins.map((el, i) => positions[i]! + el.offsetHeight);
    const occupied = wideBlocks.map(block => {
      const top = block.parentElement!.offsetTop;
      return margins.some((el, i) => el.parentElement!.offsetTop <= top && ends[i]! > top);
    });
    margins.forEach((el, i) => { el.style.top = positions[i] + 'px'; });
    wideBlocks.forEach((el, i) => el.toggleAttribute('data-occupied', occupied[i]));
  } else {
    page.querySelectorAll('[data-occupied]').forEach(el => el.removeAttribute('data-occupied'));
  }
  page.style.marginBottom = Math.max(0, bottom - page.offsetHeight) + 'px';
}

function spotAt(blocks: HTMLElement[], top: number, scroll: number): ReadingSpot {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid]!.offsetTop <= top) low = mid + 1;
    else high = mid;
  }
  const i = Math.max(0, low - 1);
  const el = blocks[i]!;
  const height = (blocks[i + 1]?.offsetTop ?? el.offsetTop + el.offsetHeight) - el.offsetTop;
  return { block: i + Math.min(0.9999, Math.max(0, top - el.offsetTop) / Math.max(1, height)), scroll };
}

/** Each tab keeps its own place, through edits and changes of look. The saved place is for the next time the file opens. */
const places = new Map<string, ReadingSpot>();

export function useReadingLayout(store: ReadingPlaces, path: WsPath, viewKey: string, ready: boolean, words: number, content: unknown) {
  const key = viewKey + '\0' + path;
  const viewport = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  /** Where a jump is heading, until the page gets there. */
  const target = useRef<HTMLElement | null>(null);
  const [current, setCurrent] = useState(-1);
  const [minutes, setMinutes] = useState(Math.ceil(words / 230));
  useLayoutEffect(() => {
    if (!ready) return;
    const root = viewport.current!;
    const paper = page.current!;
    const blocks = [...paper.querySelectorAll<HTMLElement>('[data-block]')];
    const headings = blocks.filter(el => el.hasAttribute('data-section'));
    let spot: ReadingSpot = places.get(key) ?? store.get(path);
    const measure = () => {
      const max = root.scrollHeight - root.clientHeight;
      // Scaled displays stop a fraction of a pixel short of the end.
      const scroll = max > 0 ? (max - root.scrollTop < 1 ? 1 : Math.max(0, root.scrollTop / max)) : 0;
      const top = root.scrollTop - paper.offsetTop;
      const threshold = top + root.clientHeight * 0.2;
      const active = headings.findLast(h => h.offsetTop <= threshold);
      setCurrent(Number((scroll === 1 ? headings.at(-1) : active)?.dataset.block ?? -1));
      setMinutes(Math.ceil(words * (1 - scroll) / 230));
      return spotAt(blocks, top, scroll);
    };
    const restore = () => {
      arrange(paper);
      if (target.current?.isConnected) {
        // Going back to the old place would cancel the jump.
        target.current.scrollIntoView({ block: 'start' });
        spot = measure();
        return;
      }
      const index = Math.floor(spot.block ?? 0);
      const el = blocks[index];
      const max = root.scrollHeight - root.clientHeight;
      if (el && spot.block !== undefined && spot.scroll !== 1 && spot.scroll !== 0 && spot.block > 0) {
        const height = (blocks[index + 1]?.offsetTop ?? el.offsetTop + el.offsetHeight) - el.offsetTop;
        root.scrollTop = paper.offsetTop + el.offsetTop + height * (spot.block - index);
      } else root.scrollTop = max * (spot.scroll ?? 0);
      measure();
    };
    const save = () => {
      spot = measure();
      places.set(key, spot);
      store.setSpot(path, spot);
    };
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(root);
    observer.observe(paper);
    root.addEventListener('scroll', save);
    const arrive = () => { target.current = null; };
    const arrivals = ['scrollend', 'wheel', 'pointerdown'];
    arrivals.forEach(type => root.addEventListener(type, arrive, { passive: true }));
    const flush = () => store.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', save);
      arrivals.forEach(type => root.removeEventListener(type, arrive));
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [store, path, key, ready, words, content]);
  useLayoutEffect(() => {
    const paper = page.current!;
    const sizes = new ResizeObserver(() => arrange(paper));
    const observe = () => {
      sizes.disconnect();
      paper.querySelectorAll('.note-margin').forEach(el => sizes.observe(el));
      arrange(paper);
    };
    const changes = new MutationObserver(observe);
    changes.observe(paper, { childList: true, subtree: true });
    observe();
    return () => { sizes.disconnect(); changes.disconnect(); };
  }, []);
  const jump = (el: HTMLElement, smooth = false) => {
    target.current = el;
    jumpTo(el, smooth);
  };
  return { viewport, page, current, minutes, jump };
}
