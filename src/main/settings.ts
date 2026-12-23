import { cleanLimits } from '../shared/history-limits';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AppSettings, type CustomTheme, PRESETS, INTERFACE_PARTS, type InterfacePart, type InterfacePreset, PRESET_PARTS, shows, type TokenOverrides,
} from '../contracts/theme-engine';
import { cleanViews } from '../shared/file-kind/views';
import { getConfig } from '../shared/config';
import { moveAside, readJsonFile, reportDamaged, writeJsonAtomic } from './app-data';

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

/**
 * What a new install starts with: the Calm interface and the Notebook mode
 * (with the Workspace switch, offered by default). Settings files from before
 * presets read as Power in the Workspace mode, so nobody loses a control.
 */
const NEW_INSTALL: Partial<AppSettings> = { interfacePreset: 'calm', shellMode: 'notebook' };

export class SettingsStore {
  private cache: AppSettings | null = null;
  private loading: Promise<AppSettings> | null = null;
  private writes = Promise.resolve();
  /** No settings file and no sign of earlier use when the app started. */
  private readonly freshInstall: boolean;
  /** The settings file could be neither read nor moved aside: it must not be written over. */
  private protectedOriginal = false;

  /** `priorUse`: app data files whose presence means the app was used before (a settings file may never have been written). */
  constructor(
    private readonly file: string,
    readonly themesFolder: string,
    priorUse: readonly string[] = [],
  ) {
    this.freshInstall = !existsSync(file) && !priorUse.some((marker) => existsSync(marker));
  }

  private defaults(): AppSettings {
    return { theme: getConfig().tokens.defaultTheme, typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null };
  }

  /** Native menus are synchronous. Startup loads settings before opening a window. */
  shows(part: InterfacePart): boolean {
    return shows(this.cache, part);
  }

  async get(): Promise<AppSettings> {
    if (this.cache) return this.cache;
    // One read at a time: a second would find a damaged file already moved aside.
    this.loading ??= this.load().catch((error: unknown) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private async load(): Promise<AppSettings> {
    let read = await readJsonFile<unknown>(this.file);
    // Valid JSON that is not a settings object is as damaged as invalid JSON.
    if (read.state === 'ok' && (typeof read.value !== 'object' || read.value === null || Array.isArray(read.value))) {
      read = { state: 'corrupt', backup: await moveAside(this.file) };
    }
    if (read.state === 'corrupt' || read.state === 'unreadable') {
      reportDamaged({ file: this.file, backup: read.state === 'corrupt' ? read.backup : null });
    }
    // A file we could not read or move aside is still there: never write over it.
    this.protectedOriginal = read.state === 'unreadable' || (read.state === 'corrupt' && !read.backup);
    // A damaged file is not a new install: it reads as an older file, so Power.
    const newInstall = read.state === 'missing' && this.freshInstall;
    const raw = read.state === 'ok' ? read.value : newInstall ? NEW_INSTALL : {};
    const settings = this.clean(raw, await this.themeIds().catch(() => new Set<string>()));
    // Write the starting preset down at once, so the next launch (by then with
    // a workspace opened) does not take an untouched new install for an older one.
    if (newInstall || (read.state === 'corrupt' && read.backup)) {
      await writeJsonAtomic(this.file, settings).catch((error: unknown) => console.warn('settings.json could not be written', error));
    }
    this.cache = settings;
    return settings;
  }

  // Overlapping controls must merge against the last successful save.
  set(patch: Partial<AppSettings>): Promise<AppSettings> {
    const save = this.writes.then(() => this.savePatch(patch));
    this.writes = save.then(() => {}, () => {});
    return save;
  }

  private async savePatch(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.get();
    if ('historyLimits' in patch && !cleanLimits(patch.historyLimits)) throw new Error('Invalid history limits');
    const mergedKeymap = patch.keymap !== undefined ? patch.keymap : current.keymap;
    const next = this.clean(
      {
        ...current,
        ...patch,
        ...presetPatch(current, patch),
        typography: { ...current.typography, ...(patch.typography ?? {}) },
        ...(mergedKeymap ? { keymap: mergedKeymap } : {}),
      },
      await this.themeIds(),
    );
    if (this.protectedOriginal) {
      // Try once more to move the unread file aside; until then changes last only this session.
      if (await moveAside(this.file) || !existsSync(this.file)) this.protectedOriginal = false;
      else console.warn('settings.json is unreadable and could not be moved aside; this change is not saved');
    }
    if (!this.protectedOriginal) await writeJsonAtomic(this.file, next);
    this.cache = next;
    return next;
  }

  async saveTheme(input: CustomTheme): Promise<{ ok: boolean; themes: CustomTheme[] }> {
    const cleanId = input.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (!cleanId || !ID.test(cleanId)) return { ok: false, themes: (await this.listThemes()).themes };
    const validated = validTheme(cleanId, input);
    if (!validated) return { ok: false, themes: (await this.listThemes()).themes };
    await mkdir(this.themesFolder, { recursive: true });
    await writeJsonAtomic(join(this.themesFolder, `${cleanId}.json`), {
      name: validated.name,
      base: validated.base,
      tokens: validated.tokens,
    });
    return { ok: true, themes: (await this.listThemes()).themes };
  }

  async deleteTheme(id: string): Promise<{ ok: boolean; themes: CustomTheme[] }> {
    if (!ID.test(id)) return { ok: false, themes: (await this.listThemes()).themes };
    try {
      await unlink(join(this.themesFolder, `${id}.json`));
    } catch {
      return { ok: false, themes: (await this.listThemes()).themes };
    }
    if (this.cache?.theme === id) await this.set({ theme: getConfig().tokens.defaultTheme });
    return { ok: true, themes: (await this.listThemes()).themes };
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
    const defaultViews = cleanViews(v.defaultViews);
    const presets = Object.keys(getConfig().tokens.themes);
    const theme = typeof v.theme === 'string' && (presets.includes(v.theme) || customIds.has(v.theme)) ? v.theme : d.theme;
    const [min, max] = getConfig().behavior.fontScaleRange;
    const scale = typeof t.scale === 'number' && Number.isFinite(t.scale) ? Math.min(Math.max(t.scale, min), max) : 1;
    const font = (f: unknown) => (typeof f === 'string' && f.trim() && f.length <= MAX_FONT && SAFE_VALUE.test(f) ? f.trim() : null);
    const [narrowest, widest] = getConfig().behavior.sidebarWidthRange;
    const sidebarWidth = typeof v.sidebarWidth === 'number' && Number.isFinite(v.sidebarWidth) ? Math.round(Math.min(Math.max(v.sidebarWidth, narrowest), widest)) : null;
    const parts = cleanParts(v);
    const historyLimits = cleanLimits(v.historyLimits);
    const autoSave = v.autoSave === false ? false : undefined;
    const shellMode = v.shellMode === 'notebook' ? ('notebook' as const) : undefined;
    const rawKeymap = typeof v.keymap === 'object' && v.keymap !== null ? (v.keymap as Record<string, unknown>) : null;
    const keymap: Record<string, string> = {};
    if (rawKeymap) {
      for (const [cmd, binding] of Object.entries(rawKeymap)) {
        if (ID.test(cmd) && typeof binding === 'string' && binding.trim() && binding.length <= 64 && SAFE_VALUE.test(binding)) {
          keymap[cmd] = binding.trim();
        }
      }
    }
    return {
      theme,
      ...(historyLimits ? { historyLimits } : {}),
      typography: { uiFont: font(t.uiFont), monoFont: font(t.monoFont), scale },
      sidebarWidth,
      ...(v.headerSize === 'standard' || v.headerSize === 'large' ? { headerSize: v.headerSize } : {}),
      ...(typeof v.headingScale === 'number' && Number.isFinite(v.headingScale) && v.headingScale !== 1
        ? { headingScale: Math.min(max, Math.max(min, v.headingScale)) } : {}),
      ...(typeof v.canvasBorder === 'number' && Number.isInteger(v.canvasBorder) && v.canvasBorder >= 0 && v.canvasBorder <= 6
        ? { canvasBorder: v.canvasBorder } : {}),
      ...(v.showHiddenFiles === true ? { showHiddenFiles: true } : {}),
      ...(v.fileIconTheme === 'color' || v.fileIconTheme === 'minimal' || v.fileIconTheme === 'none'
        ? { fileIconTheme: v.fileIconTheme } : {}),
      ...(v.fileExtensions === 'hidden' || v.fileExtensions === 'tag' ? { fileExtensions: v.fileExtensions } : {}),
      ...(v.treeSort === 'modified' || v.treeSort === 'created' || v.treeSort === 'manual' ? { treeSort: v.treeSort } : {}),
      ...(v.treeLocked === true ? { treeLocked: true } : {}),
      ...(v.playAudioOnOpen === true ? { playAudioOnOpen: true } : {}),
      ...(v.playVideoOnOpen === true ? { playVideoOnOpen: true } : {}),
      ...(Object.keys(defaultViews).length ? { defaultViews } : {}),
      ...(v.vimKeybindings === true ? { vimKeybindings: true } : {}),
      ...(v.formatTables === true ? { formatTables: true } : {}),
      ...parts,
      ...(v.viewModes === 'workspace' || v.viewModes === 'notebook' ? { viewModes: v.viewModes } : {}),
      ...(autoSave === false ? { autoSave: false } : {}),
      ...(shellMode ? { shellMode } : {}),
      ...(Object.keys(keymap).length > 0 ? { keymap } : {}),
    };
  }
}

/**
 * A patch naming interface parts without a preset switches to Custom, from
 * the parts in force; choosing a named preset drops the stored parts.
 */
function presetPatch(current: AppSettings, patch: Partial<AppSettings>): Partial<AppSettings> {
  if (PRESETS.some(preset => preset === patch.interfacePreset)) {
    return Object.fromEntries(INTERFACE_PARTS.map((part) => [part, undefined]));
  }
  const named = INTERFACE_PARTS.filter((part) => typeof patch[part] === 'boolean');
  if (patch.interfacePreset !== 'custom' && named.length === 0) return {};
  return {
    interfacePreset: 'custom',
    ...Object.fromEntries(INTERFACE_PARTS.map((part) => [part, typeof patch[part] === 'boolean' ? patch[part] : shows(current, part)])),
  };
}

/**
 * The stored preset and, for Custom, every part. A file without a preset is
 * from before presets, when each part showed unless turned off: Power, or
 * Custom if it turned any off. A Custom mix equal to a preset becomes it.
 */
function cleanParts(v: Record<string, unknown>): Partial<AppSettings> {
  const stored = v.interfacePreset;
  const preset: InterfacePreset = PRESETS.find(name => name === stored) ??
    (stored === 'custom' || INTERFACE_PARTS.some(part => v[part] === false) ? 'custom' : 'power');
  if (preset !== 'custom') {
    // Before the registry, toolbar visibility was independent of named presets.
    if (v.showMarkdownToolbar === false) return { interfacePreset: 'custom', ...PRESET_PARTS[preset], showMarkdownToolbar: false };
    return { interfacePreset: preset };
  }
  const values = Object.fromEntries(INTERFACE_PARTS.map((part) => [part, typeof v[part] === 'boolean' ? v[part] : PRESET_PARTS.power[part]])) as Record<InterfacePart, boolean>;
  for (const named of PRESETS) {
    if (INTERFACE_PARTS.every((part) => values[part] === PRESET_PARTS[named][part])) return { interfacePreset: named };
  }
  return { interfacePreset: 'custom', ...values };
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
