import type { Command } from '../../contracts/command-palette';

/**
 * Block: reader-view. Keyboard access to the + beside each paragraph. One
 * command goes to the paragraph being read, so none of them is a Tab stop.
 */
const readers = new Map<HTMLElement, () => void>();

/** The Reader in the active pane, while its margin can change. */
const target = () => [...readers].find(([el]) =>
  el.dataset.change === 'true' && el.closest('.pane.is-active') && el.querySelector('.reader-add-zone'))?.[1];

/** App-shell registers this, so Settings lists the shortcut without a Reader open. */
export const marginCommand: Command = {
  id: 'addToMargin', title: 'Reader: Add to Margin', enabled: () => Boolean(target()), run: () => target()?.(),
};

export function holdMargin(reader: HTMLElement, start: () => void) {
  readers.set(reader, start);
  return () => { readers.delete(reader); };
}

const buttons = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('.reader-add-zone button')];

export function onScreen(el: Element, viewport: HTMLElement) {
  const box = el.getBoundingClientRect();
  const { top, bottom } = viewport.getBoundingClientRect();
  return box.bottom > top && box.top < bottom;
}

/** Goes to the paragraph holding focus or the next one, otherwise the first on screen. */
export function focusMargin(page: HTMLElement, viewport: HTMLElement) {
  const { top } = viewport.getBoundingClientRect();
  const all = buttons(page);
  const focused = page.contains(document.activeElement) ? document.activeElement!.closest('[data-block]') : null;
  const here = focused && onScreen(focused, viewport)
    ? all.find(b => focused.contains(b) || focused.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    // Skip a paragraph with only its last line still showing.
    : all.find(b => b.closest('.reader-anchor')!.getBoundingClientRect().bottom > top + b.offsetHeight);
  (here ?? all.at(-1))?.focus();
}

export function moveMargin(page: HTMLElement, from: Element, by: 1 | -1) {
  const all = buttons(page);
  all[all.indexOf(from as HTMLElement) + by]?.focus();
}
