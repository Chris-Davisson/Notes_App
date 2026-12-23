import type { NotesApi } from '../../contracts/ipc';
import { shows, type AppSettings, type CustomTheme } from '../../contracts/theme-engine';
import type { TokensConfig } from '../../shared/config/schema';
import { tokenVarName } from '../../shared/tokens/compile';

/**
 * Block: theme-engine (renderer). The build compiles `config/tokens.json` to
 * CSS custom properties (`:root` and `[data-theme]`); at run time the engine
 * picks the preset with `data-theme` on the root element and sets a custom
 * theme's overrides and the typography as inline custom properties on it, so
 * no component changes (VISION §1, Phase 3 decision 5).
 */
export interface ThemeApplication {
  preset: string;
  props: Record<string, string>;
}

/** What to put on the root element for these settings. Unknown themes fall back to the default preset. */
export function themeProperties(settings: AppSettings, customs: readonly CustomTheme[], tokens: TokensConfig): ThemeApplication {
  const custom = customs.find((t) => t.id === settings.theme);
  const preset = custom ? custom.base : tokens.themes[settings.theme] ? settings.theme : tokens.defaultTheme;
  const props: Record<string, string> = {};
  for (const [group, values] of Object.entries(custom?.tokens ?? {})) for (const [key, value] of Object.entries(values)) props[tokenVarName(group, key)] = String(value);
  if (settings.headingScale) props['--md-heading-scale'] = String(settings.headingScale);
  if (settings.canvasBorder !== undefined) props['--canvas-border'] = settings.canvasBorder + 'px';
  const { uiFont, monoFont, scale } = settings.typography;
  if (uiFont) props[tokenVarName('font', 'ui')] = uiFont;
  if (monoFont) props[tokenVarName('font', 'mono')] = monoFont;
  if (scale !== 1) {
    for (const [key, value] of Object.entries(tokens.base.font ?? {})) {
      if (!key.startsWith('size-')) continue;
      const px = Number.parseFloat(String(custom?.tokens.font?.[key] ?? value));
      if (Number.isFinite(px)) props[tokenVarName('font', key)] = `${Math.round(px * scale * 100) / 100}px`;
    }
  }
  return { preset, props };
}

export interface ThemeEngine {
  /** Loads the settings and custom themes and applies them; resolves before the app first paints. */
  start(): Promise<void>;
  settings(): AppSettings | null;
  themes(): { folder: string; presets: string[]; customs: CustomTheme[] };
  set(patch: Partial<AppSettings>): Promise<void>;
  /** The next theme: presets, then custom themes, wrapping round. */
  cycle(): Promise<void>;
  /** Re-reads the themes folder (a theme file was added or edited). */
  reloadThemes(): Promise<void>;
  /** Saves a custom theme to app data and refreshes the theme list. */
  saveTheme?(theme: CustomTheme): Promise<boolean>;
  /** Deletes a custom theme from app data and refreshes the theme list. */
  deleteTheme?(id: string): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}

export function createThemeEngine(api: Pick<NotesApi, 'invoke' | 'on'>, tokens: TokensConfig, root: HTMLElement): ThemeEngine {
  let settings: AppSettings | null = null;
  let customs: CustomTheme[] = [];
  /** The same object until the themes are read again, so it can be a store snapshot. */
  let listing = { folder: '', presets: Object.keys(tokens.themes), customs };
  let applied: string[] = [];
  const listeners = new Set<() => void>();
  const presets = Object.keys(tokens.themes);

  const apply = () => {
    if (!settings) return;
    const { preset, props } = themeProperties(settings, customs, tokens);
    for (const name of applied) if (!(name in props)) root.style.removeProperty(name);
    for (const [name, value] of Object.entries(props)) root.style.setProperty(name, value);
    applied = Object.keys(props);
    root.dataset.theme = preset;
    root.dataset.headerSize = settings.headerSize ?? 'compact';
    root.dataset.markdownToolbar = shows(settings, 'showMarkdownToolbar') ? 'visible' : 'hidden';
    listeners.forEach((l) => l());
  };

  const loadThemes = async () => {
    const list = await api.invoke('settings:listThemes');
    customs = list.themes;
    listing = { folder: list.folder, presets, customs };
  };

  return {
    async start() {
      api.on('settings:changed', (next) => {
        settings = next;
        apply();
      });
      const [s] = await Promise.all([api.invoke('settings:get'), loadThemes()]);
      settings = s;
      apply();
    },
    settings: () => settings,
    themes: () => listing,
    async set(patch) {
      settings = await api.invoke('settings:set', patch);
      apply();
    },
    async cycle() {
      const ids = [...presets, ...customs.map((t) => t.id)];
      const i = settings ? ids.indexOf(settings.theme) : -1;
      await this.set({ theme: ids[(i + 1) % ids.length]! });
    },
    async reloadThemes() {
      await loadThemes();
      apply();
    },
    async saveTheme(theme) {
      const res = await api.invoke('settings:saveTheme', theme);
      customs = res.themes;
      listing = { folder: listing.folder, presets, customs };
      apply();
      return res.ok;
    },
    async deleteTheme(id) {
      const res = await api.invoke('settings:deleteTheme', id);
      customs = res.themes;
      listing = { folder: listing.folder, presets, customs };
      settings = await api.invoke('settings:get');
      apply();
      return res.ok;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
