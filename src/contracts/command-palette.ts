/**
 * Block: command-palette (renderer). Every command any block offers, in one
 * registry, run from the palette or by hotkey. Default bindings come from
 * `config/behavior.json#keymap` (Phase 3 decision 6).
 *
 * A binding is `Mod+Shift+P` style: modifiers `Mod` (Ctrl, or Cmd on macOS),
 * `Ctrl`, `Alt`, `Shift`, then one key as `KeyboardEvent.key` names it.
 */
/** The fields of a key event a binding matches against: a DOM `KeyboardEvent`, or one main forwards from a page frame (Phase 5 decision 9). */
export interface KeyInput {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
  code: string;
}

export interface Command {
  /** Stable id; the keymap's key. */
  id: string;
  title: string;
  /** Whether it can run now; hidden from the palette and ignored by hotkeys when false. */
  enabled?(): boolean;
  run(): void;
}

export interface CommandRegistry {
  /** Adds commands; returns the function that removes them. */
  register(commands: readonly Command[]): () => void;
  list(): Command[];
  /** Every registered command, including ones currently disabled in the active context (for Settings keymap editing). */
  listAll?(): Command[];
  run(id: string): boolean;
  /** The binding for a command, as shown in the palette. */
  bindingOf(id: string): string | undefined;
  /** Updates the active keymap bindings at run time. */
  setKeymap?(keymap: Readonly<Record<string, string>>): void;
  /** Runs the command bound to this key event; true when one ran. */
  dispatch(event: KeyInput): boolean;
  subscribe(listener: () => void): () => void;
}
