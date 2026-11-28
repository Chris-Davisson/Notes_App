import { describe, expect, it } from 'vitest';
import type { AppSettings } from '../../contracts/theme-engine';
import { getConfig } from '../../shared/config';
import { createThemeEngine, themeProperties } from '.';

const tokens = getConfig().tokens;
const plain: AppSettings = { theme: 'dark', typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null };

describe('theme-engine', () => {
  it('a preset is just data-theme, with no overrides', () => {
    expect(themeProperties(plain, [], tokens)).toEqual({ preset: 'dark', props: {} });
    expect(themeProperties({ ...plain, theme: 'missing' }, [], tokens).preset).toBe(tokens.defaultTheme);
  });

  it('a custom theme overrides tokens on its preset; typography scales every font size', () => {
    const dusk = { id: 'dusk', name: 'Dusk', base: 'light', tokens: { color: { accent: 'orange' }, font: { 'size-md': '15px' } } };
    const app = themeProperties({ theme: 'dusk', typography: { uiFont: 'Inter', monoFont: null, scale: 2 }, sidebarWidth: null }, [dusk], tokens);
    expect(app.preset).toBe('light');
    expect(app.props['--color-accent']).toBe('orange');
    expect(app.props['--font-ui']).toBe('Inter');
    expect(app.props['--font-size-md']).toBe('30px');
    expect(app.props['--font-size-xs']).toBe(`${Number.parseFloat(String(tokens.base.font!['size-xs'])) * 2}px`);
  });

  it('a token override changes the computed custom property with no component change', async () => {
    // A stand-in for the root element: the engine only touches its style properties and data-theme.
    const props = new Map<string, string>();
    const root = {
      dataset: {} as Record<string, string>,
      style: { setProperty: (n: string, v: string) => props.set(n, v), removeProperty: (n: string) => props.delete(n), getPropertyValue: (n: string) => props.get(n) ?? '' },
    } as unknown as HTMLElement;
    let settings: AppSettings = { theme: 'dusk', typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null };
    const api = {
      invoke: async (channel: string, patch?: Partial<AppSettings>) => {
        if (channel === 'settings:get') return settings;
        if (channel === 'settings:listThemes') return { folder: '/t', themes: [{ id: 'dusk', name: 'Dusk', base: 'dark', tokens: { color: { accent: 'orange' } } }] };
        settings = { ...settings, ...patch };
        return settings;
      },
      on: () => () => {},
    };
    const engine = createThemeEngine(api as never, tokens, root);
    await engine.start();
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.getPropertyValue('--color-accent')).toBe('orange');
    await engine.set({ theme: 'light' });
    expect(root.dataset.theme).toBe('light');
    expect(root.style.getPropertyValue('--color-accent')).toBe('');
  });
});
