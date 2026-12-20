import type { KeyInput } from '../../contracts/command-palette';

/**
 * Keymap bindings (`config/behavior.json#keymap`) parsed and matched against
 * key events. Shared by the renderer's command registry and main, which matches
 * hotkeys pressed inside a page frame (Phase 5 decision 9). Not a block.
 */
export interface Binding {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** `KeyboardEvent.code` for keys that have one fixed code (letters, digits, punctuation), else `KeyboardEvent.key`. */
  code?: string;
  key?: string;
}

/** Punctuation by `KeyboardEvent.code`, so Shift (which changes `key`) still matches. */
const PUNCTUATION: Record<string, string> = {
  '\\': 'Backslash',
  '/': 'Slash',
  ',': 'Comma',
  '.': 'Period',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '-': 'Minus',
  '=': 'Equal',
  '`': 'Backquote',
};

export function parseBinding(text: string): Binding | null {
  const parts = text.split('+');
  const last = parts.pop();
  if (!last) return null;
  const b: Binding = { mod: false, ctrl: false, alt: false, shift: false };
  for (const p of parts) {
    const m = p.toLowerCase();
    if (m === 'mod') b.mod = true;
    else if (m === 'ctrl') b.ctrl = true;
    else if (m === 'alt') b.alt = true;
    else if (m === 'shift') b.shift = true;
    else return null;
  }
  if (/^[a-z]$/i.test(last)) b.code = `Key${last.toUpperCase()}`;
  else if (/^[0-9]$/.test(last)) b.code = `Digit${last}`;
  else if (PUNCTUATION[last]) b.code = PUNCTUATION[last];
  else b.key = last;
  return b;
}

export function matches(b: Binding, e: KeyInput, mac: boolean): boolean {
  const ctrl = b.ctrl || (b.mod && !mac);
  const meta = b.mod && mac;
  if (e.ctrlKey !== ctrl || e.metaKey !== meta || e.altKey !== b.alt || e.shiftKey !== b.shift) return false;
  return b.code ? e.code === b.code : e.key.toLowerCase() === b.key!.toLowerCase();
}

/** True when the event matches any binding in the keymap. */
export function createKeymapMatcher(keymap: Readonly<Record<string, string>>, mac: boolean): (e: KeyInput) => boolean {
  const bindings = Object.values(keymap).flatMap((text) => {
    const b = parseBinding(text);
    return b ? [b] : [];
  });
  return (e) => bindings.some((b) => matches(b, e, mac));
}

/** A binding as the keys it needs on this platform, so `Mod+T` and `Ctrl+T` compare equal off a Mac. */
function chordOf(text: string, mac: boolean): string | null {
  const b = parseBinding(text);
  if (!b) return null;
  return [b.ctrl || (b.mod && !mac), b.mod && mac, b.alt, b.shift, b.code ?? (b.key ?? '').toLowerCase()].join('|');
}

/**
 * The keymap in force: the defaults with the user's overrides. A default whose
 * keys the user gave to a different command is left out, so a default added in
 * a later version never takes over a shortcut the user chose (dispatch takes
 * the first match in order).
 */
export function effectiveKeymap(
  defaults: Readonly<Record<string, string>>,
  overrides: Readonly<Record<string, string>>,
  mac: boolean,
): Record<string, string> {
  const claimed = new Set(Object.values(overrides).map((text) => chordOf(text, mac)).filter((chord) => chord !== null));
  const kept: Record<string, string> = {};
  for (const [id, text] of Object.entries(defaults)) {
    if (Object.hasOwn(overrides, id)) continue;
    const chord = chordOf(text, mac);
    if (chord !== null && claimed.has(chord)) continue;
    kept[id] = text;
  }
  return { ...kept, ...overrides };
}
