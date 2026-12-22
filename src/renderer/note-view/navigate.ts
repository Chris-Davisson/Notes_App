/**
 * Block: note-view. Keyboard movement shared by all formatted views. The
 * page and the focus move together, so Tab continues from what you chose.
 */
export function jumpTo(el: HTMLElement, smooth = false) {
  const still = !smooth || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
  if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/** Remembers which citation opened each note, including citations inside notes. */
export function noteTrail() {
  let steps: { note: HTMLElement; from: HTMLElement }[] = [];
  return {
    open(note: HTMLElement, from: HTMLElement) {
      steps = [...steps.filter(step => step.note !== note), { note, from }];
      note.focus();
    },
    /** The citation that led to the note holding focus. */
    back() {
      const at = steps.findLastIndex(step => step.note.contains(document.activeElement));
      const step = steps[at];
      steps = steps.slice(0, Math.max(0, at));
      return step?.from.isConnected ? step.from : undefined;
    },
  };
}
