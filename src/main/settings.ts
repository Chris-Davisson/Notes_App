import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppSettings, CustomTheme, TokenOverrides } from '../contracts/theme-engine';
import { getConfig } from '../shared/config';
import { readJson, writeJsonAtomic } from './app-data';

/**
 * `settings:*` (src/contracts/theme-engine.ts): app-wide settings and custom
 * themes in app data, not in any workspace (Phase 3 decision 5). Not a block:
 * bootstrap glue like app state. Custom themes may only override tokens that
 * exist, with plain values, so a theme file cannot add CSS of its own.
 */
const ID = /^[\w-]+$/;
/** A token value: no characters that could end or open a CSS declaration. */
const SAFE_VALUE = /^[^;{}<>]*$/;
const MAX_VALUE = 200;
const MAX_FONT = 300;

export class SettingsStore {
  private cache: AppSettings | null = null;

  constructor(
    private readonly file: string,
    readonly themesFolder: string,
  ) {}

  private defaults(): AppSettings {
    return { theme: getConfig().tokens.defaultTheme, typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null };
  }

  async get(): Promise<AppSettings> {
    if (!this.cache) this.cache = this.clean(await readJson<unknown>(this.file, {}), await this.themeIds());
    return this.cache;
  }

  async set(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.get();
    const next = this.clean({ ...current, ...patch, typography: { ...current.typography, ...(patch.typography ?? {}) } }, await this.themeIds());
    this.cache = next;
    await writeJsonAtomic(this.file, next);
    return next;
  }

  async listThemes(): Promise<{ folder: string; themes: CustomTheme[] }> {
    await mkdir(this.themesFolder, { recursive: true });
    const names = (await readdir(this.themesFolder)).filter((n) => n.toLowerCase().endsWith('.json'));
    const themes: CustomTheme[] = [];
    for (const name of names.sort()) {
      const id = name.slice(0, -'.json'.length);
      if (!ID.test(id)) continue;
      try {
        const theme = validTheme(id, JSON.parse(await readFile(join(this.themesFolder, name), 'utf8')));
        if (theme) themes.push(theme);
      } catch {
        // Not JSON: skipped, as the contract says.
      }
    }
    return { folder: this.themesFolder, themes };
  }

  private async themeIds(): Promise<Set<string>> {
    return new Set((await this.listThemes()).themes.map((t) => t.id));
  }

  private clean(raw: unknown, customIds: Set<string>): AppSettings {
    const d = this.defaults();
    const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const t = (typeof v.typography === 'object' && v.typography !== null ? v.typography : {}) as Record<string, unknown>;
    const presets = Object.keys(getConfig().tokens.themes);
    const theme = typeof v.theme === 'string' && (presets.includes(v.theme) || customIds.has(v.theme)) ? v.theme : d.theme;
    const [min, max] = getConfig().behavior.fontScaleRange;
    const scale = typeof t.scale === 'number' && Number.isFinite(t.scale) ? Math.min(Math.max(t.scale, min), max) : 1;
    const font = (f: unknown) => (typeof f === 'string' && f.trim() && f.length <= MAX_FONT && SAFE_VALUE.test(f) ? f.trim() : null);
    const [narrowest, widest] = getConfig().behavior.sidebarWidthRange;
    const sidebarWidth = typeof v.sidebarWidth === 'number' && Number.isFinite(v.sidebarWidth) ? Math.round(Math.min(Math.max(v.sidebarWidth, narrowest), widest)) : null;
    return { theme, typography: { uiFont: font(t.uiFont), monoFont: font(t.monoFont), scale }, sidebarWidth };
  }
}

/** A custom theme file, kept only if every override names an existing token with a plain value. */
export function validTheme(id: string, raw: unknown): CustomTheme | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  const tokens = getConfig().tokens;
  const base = typeof v.base === 'string' && tokens.themes[v.base] ? v.base : tokens.defaultTheme;
  const known = (group: string, key: string) => tokens.base[group]?.[key] !== undefined || tokens.themes[base]?.[group]?.[key] !== undefined;
  const out: TokenOverrides = {};
  const groups = typeof v.tokens === 'object' && v.tokens !== null ? (v.tokens as Record<string, unknown>) : {};
  for (const [group, values] of Object.entries(groups)) {
    if (typeof values !== 'object' || values === null) continue;
    for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
      if (!known(group, key)) continue;
      if (typeof value === 'number' ? !Number.isFinite(value) : typeof value !== 'string' || value.length > MAX_VALUE || !SAFE_VALUE.test(value)) continue;
      (out[group] ??= {})[key] = value as string | number;
    }
  }
  return { id, name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : id, base, tokens: out };
}
