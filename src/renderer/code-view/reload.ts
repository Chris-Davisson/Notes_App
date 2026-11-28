/**
 * Applying an external reload to Code/Raw View (VISION Clarification 1,
 * "External reloads keep your place"): content replaced, cursor and scroll kept,
 * undo stack cleared, because Monaco cannot keep an undo stack consistent across
 * edits it did not record. Pure over a small surface so it tests without Monaco.
 */
export interface ReloadTarget<ViewState> {
  saveViewState(): ViewState | null;
  restoreViewState(state: ViewState | null): void;
  /** Replaces the whole model; Monaco's `setValue` also resets the undo stack. */
  setValue(text: string): void;
  getValue(): string;
}

export function applyReload<V>(target: ReloadTarget<V>, newContent: string, guard: { applying: boolean }): void {
  if (target.getValue() === newContent) return;
  const view = target.saveViewState();
  guard.applying = true;
  try {
    target.setValue(newContent);
  } finally {
    guard.applying = false;
  }
  target.restoreViewState(view);
}
