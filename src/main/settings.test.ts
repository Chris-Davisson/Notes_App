import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shellModeOf, shows } from '../contracts/theme-engine';
import { getConfig } from '../shared/config';
import { SettingsStore, validTheme } from './settings';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'settings-'));
  await mkdir(join(dir, 'themes'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('app settings', () => {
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

  it('stores only interface parts turned off, and the modes offered', async () => {
    const open = () => new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes'));
    await open().set({ showWordCount: false, showContextButton: true, showExternalChanges: false, viewModes: 'both', shellMode: 'notebook' });
    const saved = await open().get();
    expect(saved).toMatchObject({ showWordCount: false, showExternalChanges: false, viewModes: 'both' });
    expect(saved).not.toHaveProperty('showContextButton');
    expect(shellModeOf(saved)).toBe('notebook');
    expect(shows(saved, 'showWordCount')).toBe(false);
    expect(shows(saved, 'showLinksPanel')).toBe(true);
    // Only one mode offered: that one is in force, whatever was last chosen.
    expect(shellModeOf({ ...saved, viewModes: undefined })).toBe('workspace');
    expect(shellModeOf({ ...saved, viewModes: 'notebook', shellMode: undefined })).toBe('notebook');
    await open().set({ viewModes: 'sideways' as never, showWordCount: undefined });
    const reset = await open().get();
    expect(reset).not.toHaveProperty('viewModes');
    expect(reset).not.toHaveProperty('showWordCount');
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
    expect(await store.get()).toEqual({ theme: getConfig().tokens.defaultTheme, typography: { uiFont: null, monoFont: null, scale: 1 }, sidebarWidth: null });
    const [, max] = getConfig().behavior.fontScaleRange;
    const next = await store.set({ theme: 'light', typography: { uiFont: 'Inter', monoFont: null, scale: 99 } });
    expect(next).toEqual({ theme: 'light', typography: { uiFont: 'Inter', monoFont: null, scale: max }, sidebarWidth: null });
    expect(await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).toEqual(next);
    expect((await store.set({ theme: 'nope' })).theme).toBe(getConfig().tokens.defaultTheme);
    const [narrowest, widest] = getConfig().behavior.sidebarWidthRange;
    expect((await store.set({ sidebarWidth: widest * 2 })).sidebarWidth).toBe(widest);
    expect((await store.set({ sidebarWidth: 0 })).sidebarWidth).toBe(narrowest);
    expect((await store.set({ sidebarWidth: null })).sidebarWidth).toBeNull();
    expect((await store.set({ typography: { uiFont: 'x; } body { color: red', monoFont: null, scale: 1 } })).typography.uiFont).toBeNull();
    expect((await store.set({ showTokenCount: false })).showTokenCount).toBe(false);
    expect((await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).showTokenCount).toBe(false);
    expect((await store.set({ showTokenCount: true })).showTokenCount).toBeUndefined();
    expect((await store.set({ autoSave: false })).autoSave).toBe(false);
    expect((await new SettingsStore(join(dir, 'settings.json'), join(dir, 'themes')).get()).autoSave).toBe(false);
    expect((await store.set({ autoSave: true })).autoSave).toBeUndefined();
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
