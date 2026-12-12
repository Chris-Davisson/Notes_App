import { describe, expect, it, vi } from 'vitest';
import { keymap } from '../../../config/behavior.json';
import { createCommandRegistry, fuzzyScore, parseBinding } from './registry';

const key = (init: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: '', code: '', ...init }) as KeyboardEvent;

describe('command registry', () => {
  it.each([true, false])('assigns a distinct default shortcut to each command (mac=%s)', (mac) => {
    const registry = createCommandRegistry(keymap, mac);
    const run = vi.fn();
    registry.register(Object.keys(keymap).map((id) => ({ id, title: id, run: () => run(id) })));
    for (const [id, text] of Object.entries(keymap)) {
      const b = parseBinding(text)!;
      const event = key({ code: b.code ?? '', key: b.key ?? '', ctrlKey: b.ctrl || (!mac && b.mod), metaKey: mac && b.mod, altKey: b.alt, shiftKey: b.shift });
      expect(registry.dispatch(event), text).toBe(true);
      expect(run).toHaveBeenLastCalledWith(id);
    }
  });

  it('runs registered commands by id and by hotkey, honouring enabled()', () => {
    const r = createCommandRegistry({ split: 'Mod+\\', down: 'Mod+Shift+\\', zen: 'Mod+Alt+Z', next: 'Ctrl+Tab' }, false);
    const split = vi.fn();
    const down = vi.fn();
    let can = false;
    const off = r.register([
      { id: 'split', title: 'Split', run: split },
      { id: 'down', title: 'Down', run: down },
      { id: 'zen', title: 'Zen', run: vi.fn(), enabled: () => can },
    ]);
    expect(r.dispatch(key({ ctrlKey: true, key: '\\', code: 'Backslash' }))).toBe(true);
    expect(split).toHaveBeenCalledTimes(1);
    // Shift turns the key into "|" but the code is the same.
    expect(r.dispatch(key({ ctrlKey: true, shiftKey: true, key: '|', code: 'Backslash' }))).toBe(true);
    expect(down).toHaveBeenCalledTimes(1);
    expect(r.dispatch(key({ ctrlKey: true, altKey: true, key: 'z', code: 'KeyZ' }))).toBe(false);
    can = true;
    expect(r.list().map((c) => c.id)).toEqual(['split', 'down', 'zen']);
    expect(r.dispatch(key({ metaKey: true, key: '\\', code: 'Backslash' }))).toBe(false);
    expect(r.run('split')).toBe(true);
    off();
    expect(r.run('split')).toBe(false);
    expect(r.bindingOf('split')).toBe('Ctrl+\\');
  });

  it('maps Mod to Cmd on macOS', () => {
    const r = createCommandRegistry({ open: 'Mod+P' }, true);
    const open = vi.fn();
    r.register([{ id: 'open', title: 'Open', run: open }]);
    expect(r.dispatch(key({ ctrlKey: true, key: 'p', code: 'KeyP' }))).toBe(false);
    expect(r.dispatch(key({ metaKey: true, key: 'p', code: 'KeyP' }))).toBe(true);
    expect(r.bindingOf('open')).toBe('⌘+P');
  });

  it('parses bindings and rejects unknown modifiers', () => {
    expect(parseBinding('Ctrl+Shift+Tab')).toEqual({ mod: false, ctrl: true, alt: false, shift: true, key: 'Tab' });
    expect(parseBinding('Mod+1')).toMatchObject({ mod: true, code: 'Digit1' });
    expect(parseBinding('Hyper+K')).toBeNull();
  });

  it('scores fuzzy matches: names and runs first, misses are null', () => {
    expect(fuzzyScore('nt', 'notes/plan/thing.md')).not.toBeNull();
    expect(fuzzyScore('xyz', 'notes/a.md')).toBeNull();
    const a = fuzzyScore('plan', 'notes/plan.md')!;
    const b = fuzzyScore('plan', 'p/l/a/n/other.md')!;
    expect(a).toBeGreaterThan(b);
    expect(fuzzyScore('', 'x')).toBe(0);
  });
});
