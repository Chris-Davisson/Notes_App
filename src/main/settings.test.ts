import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTERFACE_PARTS, shellModeOf, shows } from '../contracts/theme-engine';
import { getConfig } from '../shared/config';
import { SettingsStore, validTheme } from './settings';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'settings-'));
  await mkdir(join(dir, 'themes'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('app settings', () => {
  it('persists history budgets and rejects invalid limits without changing saved values', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const historyLimits = { versionsMiB: 200, operationsMiB: 10, editorMiB: 80, trashMiB: 70, reviewPaths: 60 };
    await open().set({ historyLimits });
    for (const editorMiB of [0, -1, 1.5, Infinity, 999999]) {
      await expect(open().set({ historyLimits: { ...historyLimits, editorMiB } })).rejects.toThrow('Invalid history limits');
    }
    expect((await open().get()).historyLimits).toEqual(historyLimits);
  });

  it('keeps only valid per-extension views and explicit playback and drag settings', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const prefs = { playAudioOnOpen: true, playVideoOnOpen: true, treeLocked: true };
    await open().set({ ...prefs, defaultViews: { md: 'article', html: 'code', jpg: 'article', csv: 'rich', unknown: 'code' } });
    const saved = await open().get();
    expect(saved.defaultViews).toEqual({ md: 'article', html: 'code' });
    expect(saved).toMatchObject(prefs);
    await open().set({ defaultViews: {}, treeLocked: false, playAudioOnOpen: false, playVideoOnOpen: false });
    const reset = await open().get();
    for (const key of [...Object.keys(prefs), 'defaultViews']) expect(reset).not.toHaveProperty(key);
  });

  it('merges overlapping preference changes in submission order', async () => {
    const file = join(dir, 'settings.json');
    const settings = new SettingsStore(file, join(dir, 'themes'));
    await Promise.all([settings.set({ treeLocked: true }), settings.set({ playVideoOnOpen: true }), settings.set({ defaultViews: { md: 'article' } })]);
    expect(await new SettingsStore(file, join(dir, 'themes')).get()).toMatchObject({ treeLocked: true, playVideoOnOpen: true, defaultViews: { md: 'article' } });
  });

  it('starts new installs Calm in Notebook, and reads older files as Power in Workspace', async () => {
    const file = join(dir, 'settings.json');
    const fresh = await new SettingsStore(file, join(dir, 'themes')).get();
    expect(fresh).toMatchObject({ interfacePreset: 'calm', shellMode: 'notebook' });
    expect(fresh).not.toHaveProperty('viewModes');
    expect(shellModeOf(fresh)).toBe('notebook');
    expect(INTERFACE_PARTS.filter((part) => shows(fresh, part))).toEqual([
      'showMarkdownToolbar', 'showWordCount', 'showPages', 'showReader', 'showCanvas', 'showLinksPanel', 'showExternalChanges',
    ]);

    // The new install's start is written down, so it lasts once a workspace has been opened.
    const used = join(dir, 'workspaces.json');
    await writeFile(used, '{}');
    expect(await new SettingsStore(file, join(dir, 'themes'), [used]).get()).toEqual(fresh);

    // No settings file, but the app was used before: not a new install.
    await rm(file);
    const returning = await new SettingsStore(file, join(dir, 'themes'), [used]).get();
    expect(returning.interfacePreset).toBe('power');
    expect(shellModeOf(returning)).toBe('workspace');

    // A file from before presets: every part showed unless turned off.
    await writeFile(file, JSON.stringify({ theme: 'light' }));
    const legacy = await new SettingsStore(file, join(dir, 'themes')).get();
    expect(legacy.interfacePreset).toBe('power');
    expect(INTERFACE_PARTS.every((part) => shows(legacy, part))).toBe(true);
    expect(shellModeOf(legacy)).toBe('workspace');
    await writeFile(file, JSON.stringify({ showWordCount: false, showTerminalButton: false }));
    const turnedOff = await new SettingsStore(file, join(dir, 'themes')).get();
    expect(turnedOff.interfacePreset).toBe('custom');
    expect(INTERFACE_PARTS.filter((part) => !shows(turnedOff, part))).toEqual(['showWordCount', 'showTerminalButton']);
  });

  it('switches presets, makes single changes Custom, and folds a matching mix back into its preset', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    expect((await open().get()).interfacePreset).toBe('calm');
    const custom = await open().set({ showTokenCount: true });
    expect(custom).toMatchObject({ interfacePreset: 'custom', showTokenCount: true, showTerminalButton: false, showWordCount: true });
    expect(await open().get()).toEqual(custom);
    const calm = await open().set({ showTokenCount: false });
    expect(calm.interfacePreset).toBe('calm');
    for (const part of INTERFACE_PARTS) expect(calm).not.toHaveProperty(part);
    const power = await open().set({ interfacePreset: 'power' });
    expect(INTERFACE_PARTS.every((part) => shows(power, part))).toBe(true);
    for (const part of INTERFACE_PARTS) expect(power).not.toHaveProperty(part);
    const chosen = await open().set({ interfacePreset: 'custom' });
    expect(chosen.interfacePreset).toBe('power');
    expect((await open().set({ showNearby: false, interfacePreset: 'custom' })).showNearby).toBe(false);
  });

  it('persists Standard, keeps native menus in sync and migrates a hidden toolbar', async () => {
    const file = join(dir, 'settings.json');
    const open = () => new SettingsStore(file, join(dir, 'themes'));
    await writeFile(file, JSON.stringify({ interfacePreset: 'calm', showMarkdownToolbar: false }));
    const legacy = await open().get();
    expect(legacy).toMatchObject({ interfacePreset: 'custom', showMarkdownToolbar: false, showDocs: false });
    const store = open();
    await store.set({ interfacePreset: 'standard' });
    expect((await open().get()).interfacePreset).toBe('standard');
    expect(store.shows('showMarkdownToolbar')).toBe(true);
    expect(store.shows('showDocs')).toBe(true);
    expect(store.shows('showAiTasks')).toBe(false);
    await store.set({ showAiTasks: true });
    expect(store.shows('showAiTasks')).toBe(true);
    expect((await open().set({ showAiTasks: false })).interfacePreset).toBe('standard');
  });

  it('stores the modes offered, with both by default', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    expect(shellModeOf(await open().set({ viewModes: 'workspace', shellMode: 'notebook' }))).toBe('workspace');
    expect((await open().get()).viewModes).toBe('workspace');
    expect(shellModeOf(await open().set({ viewModes: 'notebook', shellMode: undefined }))).toBe('notebook');
    const both = await open().set({ viewModes: 'both', shellMode: 'notebook' });
    expect(both).not.toHaveProperty('viewModes');
    expect(shellModeOf(both)).toBe('notebook');
    expect(await open().set({ viewModes: 'sideways' as never })).not.toHaveProperty('viewModes');
  });

  it('keeps a damaged settings file aside and reads it as an older file, not a new install', async () => {
    const file = join(dir, 'settings.json');
    await writeFile(file, '{ "theme": "light", ');
    const store = new SettingsStore(file, join(dir, 'themes'));
    // Overlapping first reads must share one read: a second would find the file gone.
    const [first, second] = await Promise.all([store.get(), store.get()]);
    expect(first).toBe(second);
    expect(first.interfacePreset).toBe('power');
    expect(shellModeOf(first)).toBe('workspace');
    // Read as an older file from now on, even with no other sign of earlier use.
    expect((await new SettingsStore(file, join(dir, 'themes')).get()).interfacePreset).toBe('power');
    await store.set({ theme: 'light' });
    const backups = (await readdir(dir)).filter((name) => name.startsWith('settings.json.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, backups[0]!), 'utf8')).toBe('{ "theme": "light", ');
  });

  it('moves aside valid JSON that is not a settings object', async () => {
    const file = join(dir, 'settings.json');
    await writeFile(file, '[1, 2]');
    expect((await new SettingsStore(file, join(dir, 'themes')).get()).interfacePreset).toBe('power');
    const backups = (await readdir(dir)).filter((name) => name.startsWith('settings.json.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, backups[0]!), 'utf8')).toBe('[1, 2]');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('never writes over a settings file it could not read or move aside', async () => {
    const file = join(dir, 'settings.json');
    // Unreadable: kept aside on the first save, not overwritten.
    await writeFile(file, '{"theme":"light"}');
    await chmod(file, 0o000);
    const unreadable = new SettingsStore(file, join(dir, 'themes'));
    expect((await unreadable.get()).interfacePreset).toBe('power');
    await unreadable.set({ treeLocked: true });
    const backups = (await readdir(dir)).filter((name) => name.startsWith('settings.json.corrupt-'));
    expect(backups).toHaveLength(1);
    await chmod(join(dir, backups[0]!), 0o600);
    expect(await readFile(join(dir, backups[0]!), 'utf8')).toBe('{"theme":"light"}');
    expect(await new SettingsStore(file, join(dir, 'themes')).get()).toMatchObject({ treeLocked: true });

    // Damaged in a folder that cannot change: changes last only this session.
    const locked = join(dir, 'locked');
    await mkdir(join(locked, 'themes'), { recursive: true });
    const stuck = join(locked, 'settings.json');
    await writeFile(stuck, '{ broken');
    await chmod(locked, 0o555);
    try {
      const store = new SettingsStore(stuck, join(locked, 'themes'));
      expect((await store.set({ treeLocked: true })).treeLocked).toBe(true);
      expect(await readFile(stuck, 'utf8')).toBe('{ broken');
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it('remembers file icon themes and falls back for unknown themes', async () => {
    const file = join(dir, 'settings.json');
    const open = () => new SettingsStore(file, join(dir, 'themes'));
    for (const fileIconTheme of ['color', 'minimal', 'none', 'default'] as const) {
      await open().set({ fileIconTheme });
      expect((await open().get()).fileIconTheme ?? 'default').toBe(fileIconTheme);
    }
    await writeFile(file, JSON.stringify({ fileIconTheme: 'unknown' }));
    expect((await open().get()).fileIconTheme).toBeUndefined();
  });

  it('persists tree and Vim preferences and resets them to defaults', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const prefs = { showHiddenFiles: true, fileExtensions: 'tag', vimKeybindings: true } as const;
    await open().set(prefs);
    expect(await open().get()).toMatchObject(prefs);
    await open().set({ fileExtensions: 'hidden' });
    expect(await open().get()).toMatchObject({ ...prefs, fileExtensions: 'hidden' });
    await open().set({ showHiddenFiles: false, fileExtensions: 'inline', vimKeybindings: false });
    const defaults = await open().get();
    for (const key of Object.keys(prefs)) expect(defaults).not.toHaveProperty(key);
  });

  it('defaults, merges, clamps and persists', async () => {
    const store = new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const newInstall = { interfacePreset: 'calm', shellMode: 'notebook' };
    expect(await store.get()).toEqual({ theme: getConfig().tokens.defaultTheme, typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null, ...newInstall });
    const [, max] = getConfig().behavior.fontScaleRange;
    const next = await store.set({ theme: 'light', typography: { uiFont: 'Inter', monoFont: null, scale: 99 } });
    expect(next).toEqual({ theme: 'light', typography: { uiFont: 'Inter', monoFont: null, scale: max }, sidebarWidth: null, ...newInstall });
    expect(await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).toEqual(next);
    expect((await store.set({ theme: 'nope' })).theme).toBe(getConfig().tokens.defaultTheme);
    const [narrowest, widest] = getConfig().behavior.sidebarWidthRange;
    expect((await store.set({ sidebarWidth: widest * 2 })).sidebarWidth).toBe(widest);
    expect((await store.set({ sidebarWidth: 0 })).sidebarWidth).toBe(narrowest);
    expect((await store.set({ sidebarWidth: null })).sidebarWidth).toBeNull();
    expect((await store.set({ typography: { uiFont: 'x; } body { color: red', monoFont: null, scale: 1 } })).typography.uiFont).toBeNull();
    expect((await store.set({ showTokenCount: true })).showTokenCount).toBe(true);
    expect((await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).showTokenCount).toBe(true);
    expect((await store.set({ showTokenCount: false })).showTokenCount).toBeUndefined();
    expect((await store.set({ autoSave: false })).autoSave).toBe(false);
    expect((await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).autoSave).toBe(false);
    expect((await store.set({ autoSave: true })).autoSave).toBeUndefined();
    expect((await store.set({ shellMode: 'workspace' })).shellMode).toBeUndefined();
    expect((await store.set({ shellMode: 'notebook' })).shellMode).toBe('notebook');
    expect((await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).shellMode).toBe('notebook');
    expect((await store.set({ shellMode: 'workspace' })).shellMode).toBeUndefined();
  });

  it('persists compact layout options and validates size overrides', async () => {
    const fresh = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const prefs = { headerSize: 'large' as const, headingScale: 0.85, canvasBorder: 0, showMarkdownToolbar: false };
    await fresh().set(prefs);
    expect(await fresh().get()).toMatchObject(prefs);
    const next = await fresh().set({ headerSize: 'compact', headingScale: 9, canvasBorder: -1, showMarkdownToolbar: true });
    expect(next.headingScale).toBe(getConfig().behavior.fontScaleRange[1]);
    expect(next.canvasBorder).toBeUndefined();
    expect(next.headerSize).toBeUndefined();
    expect(next.showMarkdownToolbar).toBeUndefined();
  });

  it('lists custom themes, keeping only overrides of existing tokens with plain values', async () => {
    await writeFile(join(dir, 'themes', 'dusk.json'), JSON.stringify({ name: 'Dusk', base: 'dark', tokens: { color: { accent: '#ff8800', bg: 'x}y', nope: 'red' }, radius: { md: '10px' }, bogus: { a: 'b' } } }));
    await writeFile(join(dir, 'themes', 'broken.json'), '{ not json');
    const store = new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    const { themes, folder } = await store.listThemes();
    expect(folder).toBe(join(dir, 'themes'));
    expect(themes).toEqual([{ id: 'dusk', name: 'Dusk', base: 'dark', tokens: { color: { accent: '#ff8800' }, radius: { md: '10px' } } }]);
    expect((await store.set({ theme: 'dusk' })).theme).toBe('dusk');
    expect(validTheme('x', null)).toBeNull();

    // Saves and deletes custom themes, and persists non-empty keymap overrides.
    const saved = await store.saveTheme({ id: 'aurora', name: 'Aurora', base: 'obsidian', tokens: { color: { accent: '#22d3ee' } } });
    expect(saved.ok).toBe(true);
    expect(saved.themes.map((t) => t.id)).toEqual(['aurora', 'dusk']);

    const withKeys = await store.set({ theme: 'aurora', keymap: { openFile: 'Mod+K' } });
    expect(withKeys.keymap).toEqual({ openFile: 'Mod+K' });
    const clearedKeys = await store.set({ keymap: {} });
    expect(clearedKeys.keymap).toBeUndefined();

    const deleted = await store.deleteTheme('aurora');
    expect(deleted.ok).toBe(true);
    expect((await store.get()).theme).toBe(getConfig().tokens.defaultTheme);
  });
});
