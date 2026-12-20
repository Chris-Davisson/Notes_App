import { describe, expect, it } from 'vitest';
import { effectiveKeymap } from '.';

describe('effectiveKeymap', () => {
  const defaults = { splitDown: 'Mod+Shift+\\', newTab: 'Mod+T', closeTab: 'Mod+W', newTerminal: 'Ctrl+`' };

  it('applies overrides and leaves out a default whose keys the user gave to another command', () => {
    const merged = effectiveKeymap(defaults, { newTerminal: 'Mod+T' }, true);
    expect(merged).toEqual({ splitDown: 'Mod+Shift+\\', closeTab: 'Mod+W', newTerminal: 'Mod+T' });
    // The default's spelling does not matter, only the keys.
    expect(effectiveKeymap(defaults, { newTerminal: 'mod+t' }, true)).not.toHaveProperty('newTab');
  });

  it('compares keys as pressed on the platform: Mod is Ctrl off a Mac', () => {
    expect(effectiveKeymap(defaults, { newTerminal: 'Ctrl+T' }, false)).not.toHaveProperty('newTab');
    expect(effectiveKeymap(defaults, { newTerminal: 'Ctrl+T' }, true)).toHaveProperty('newTab', 'Mod+T');
  });

  it('keeps a command the user rebound to its own default', () => {
    expect(effectiveKeymap(defaults, { newTab: 'Mod+T' }, true)).toEqual(defaults);
  });
});
