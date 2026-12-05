import type { Command, CommandRegistry } from '../../contracts/command-palette';
import { matches, parseBinding } from '../../shared/keymap';

export { parseBinding } from '../../shared/keymap';

/**
 * Block: command-palette (renderer). One registry for every command; hotkeys
 * from the keymap (`config/behavior.json#keymap`, Phase 3 decision 6).
 */
export function createCommandRegistry(initialKeymap: Readonly<Record<string, string>>, mac: boolean): CommandRegistry {
  const commands = new Map<string, Command>();
  const listeners = new Set<() => void>();
  let keymap: Readonly<Record<string, string>> = initialKeymap;
  const compile = (km: Readonly<Record<string, string>>) =>
    Object.entries(km).flatMap(([id, text]) => {
      const b = parseBinding(text);
      return b ? [{ id, b }] : [];
    });
  let bindings = compile(keymap);
  const notify = () => listeners.forEach((l) => l());
  const enabled = (c: Command) => c.enabled?.() ?? true;

  return {
    register(list) {
      for (const c of list) commands.set(c.id, c);
      notify();
      return () => {
        for (const c of list) if (commands.get(c.id) === c) commands.delete(c.id);
        notify();
      };
    },
    list: () => [...commands.values()].filter(enabled),
    listAll: () => [...commands.values()],
    run(id) {
      const c = commands.get(id);
      if (!c || !enabled(c)) return false;
      c.run();
      return true;
    },
    bindingOf(id) {
      const text = keymap[id];
      return text && mac ? text.replace(/Mod/g, '⌘') : text?.replace(/Mod/g, 'Ctrl');
    },
    setKeymap(next) {
      keymap = next;
      bindings = compile(next);
      notify();
    },
    dispatch(event) {
      for (const { id, b } of bindings) {
        if (!matches(b, event, mac)) continue;
        const c = commands.get(id);
        if (c && enabled(c)) {
          c.run();
          return true;
        }
      }
      return false;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Fuzzy match for the palettes: every query character in order, scored so
 * consecutive runs, word starts and the file name rank first. Null when it does not match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const t = text.toLowerCase();
  const nameStart = t.lastIndexOf('/') + 1;
  let score = 0;
  let at = -1;
  let run = 0;
  for (const ch of q) {
    const i = t.indexOf(ch, at + 1);
    if (i < 0) return null;
    run = i === at + 1 ? run + 1 : 0;
    score += 1 + run * 2 + (i === 0 || /[\s/._-]/.test(t[i - 1]!) ? 3 : 0) + (i >= nameStart ? 2 : 0);
    at = i;
  }
  return score - t.length / 100;
}
