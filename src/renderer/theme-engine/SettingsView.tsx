import { cleanLimits, defaultLimits, limitFields, limitKeys } from '../../shared/history-limits';
import type { BufferStore } from '../../contracts/buffer-store';
import { useId, useContext, useEffect, useMemo, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AUTO_UPDATE_LINKS_KEY, type ReleaseDownload, type SelfBuildResult, type SelfStatus } from '../../contracts/app';
import type { CommandRegistry } from '../../contracts/command-palette';
import type { WsPath } from '../../contracts/paths';
import { type AppSettings, type CustomTheme, type InterfacePart, type InterfacePreset, shows, type ViewModes } from '../../contracts/theme-engine';
import { behavior, getConfig } from '../../shared/config';
import { effectiveKeymap } from '../../shared/keymap';
import { FileIcon, FileIconTheme, FolderIcon } from '../styles/Icon';
import { api } from '../ipc';
import { configurableExtensions, viewRuleFor } from '../../shared/file-kind/views';
import { viewLabelFor } from '../view-renderers/rules';
import type { ViewMode } from '../../contracts/view-renderers';
import { SyncSettings } from './SyncSettings';
import { AgentSettings } from './AgentSettings';
import { LlmSettings } from './LlmSettings';
import { getSettingsPage, setSettingsPage, subscribeSettingsPage, type SettingsPage } from './settings-page';
import { ThemeContext } from './context';
import type { ThemeEngine } from '.';
import './theme-engine.css';

const FILE_ICON_THEMES = [
  ['default', 'Default'], ['color', 'Color'], ['minimal', 'Minimal'], ['none', 'None'],
] as const;

function FileIconPicker({ value, onChange }: {
  value: NonNullable<AppSettings['fileIconTheme']>;
  onChange(theme: NonNullable<AppSettings['fileIconTheme']>): void;
}) {
  const group = useId();
  return (
    <fieldset className="settings__icons">
      <legend>File icon theme</legend>
      <div className="settings__icon-options">
        {FILE_ICON_THEMES.map(([theme, label]) => (
          <label key={theme}>
            <input type="radio" name={group} value={theme} checked={value === theme}
              onChange={() => onChange(theme)} />
            {label}
            <span aria-hidden="true">
              <FileIconTheme.Provider value={theme}>
                <FolderIcon /><FileIcon path="Notes.md" /><FileIcon path="Photo.png" /><FileIcon path="App.ts" />
              </FileIconTheme.Provider>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SCALE_STEP = 0.05;
const noSubscribe = () => () => {};

const EDITABLE_COLOR_KEYS: readonly { key: string; label: string }[] = [
  { key: 'bg', label: 'App Background' },
  { key: 'surface', label: 'Surface / Sidebar' },
  { key: 'surface-raised', label: 'Raised Surface' },
  { key: 'border', label: 'Border' },
  { key: 'text', label: 'Primary Text' },
  { key: 'text-muted', label: 'Muted Text' },
  { key: 'accent', label: 'Primary Accent' },
  { key: 'accent-strong', label: 'Strong Accent' },
  { key: 'canvas-bg', label: 'Canvas Background' },
  { key: 'card-bg', label: 'Card Background' },
  { key: 'edge', label: 'Connector Edge' },
  { key: 'danger', label: 'Danger' },
  { key: 'warning', label: 'Warning' },
  { key: 'success', label: 'Success' },
];

function formatRecordedBinding(e: ReactKeyboardEvent, mac: boolean): string | null {
  const ignore = new Set(['Shift', 'Control', 'Alt', 'Meta']);
  if (ignore.has(e.key)) return null;
  const parts: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (mac && e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (parts.length === 0) return null;
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(key);
  return parts.join('+');
}

const isHex6 = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

/**
 * The Settings & Self-Customization Studio (Phase 3 decision 5, expanded):
 * visual theme gallery, live custom theme editor, typography, interactive
 * shortcut recorder, and live self-hosting / self-rebuild controls.
 */
export function SettingsView({
  buffers,
  sessionId,
  workspaceId,
  registry,
  onOpenFile,
  onRefreshTree,
}: {
  buffers: BufferStore;
  workspaceId: string;
  sessionId: string;
  registry?: CommandRegistry;
  onOpenFile?(path: WsPath): void;
  onRefreshTree?(): Promise<void>;
}) {
  const engine = useContext(ThemeContext);
  const subscribe = engine?.subscribe ?? noSubscribe;
  const settings = useSyncExternalStore(subscribe, () => engine?.settings() ?? null);
  const themes = useSyncExternalStore(subscribe, () => engine?.themes() ?? null);

  const [links, setLinks] = useState<boolean | null>(null);
  const [selfStatus, setSelfStatus] = useState<SelfStatus | null>(null);
  const [buildBusy, setBuildBusy] = useState<'check' | 'build' | null>(null);
  const [buildResult, setBuildResult] = useState<SelfBuildResult | null>(null);
  const [recordingCmd, setRecordingCmd] = useState<string | null>(null);
  const [editingTheme, setEditingTheme] = useState<CustomTheme | null>(null);
  const [page, setPageState] = useState<SettingsPage>(getSettingsPage);
  const setPage = (next: SettingsPage) => {
    setSettingsPage(next);
  };

  useEffect(() => subscribeSettingsPage(setPageState), []);

  useEffect(() => {
    let live = true;
    void api.invoke('appState:get', workspaceId, AUTO_UPDATE_LINKS_KEY).then((v) => live && setLinks(v === true));
    void api.invoke('app:selfStatus').then((s) => live && setSelfStatus(s)).catch(() => {});
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const tokensCfg = getConfig().tokens;
  const defaultKeymap = behavior('keymap');
  const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

  const activeCustom = useMemo(
    () => themes?.customs.find((c) => c.id === settings?.theme) ?? null,
    [themes, settings?.theme],
  );

  useEffect(() => {
    if (activeCustom) setEditingTheme(activeCustom);
  }, [activeCustom]);

  if (!engine || !settings || !themes) return null;
  const [min, max] = behavior('fontScaleRange');
  const t = settings.typography;

  const startNewCustomTheme = async () => {
    const basePreset = tokensCfg.themes[settings.theme] ? settings.theme : activeCustom?.base ?? tokensCfg.defaultTheme;
    const slug = `custom-${themes.customs.length + 1}`;
    const created: CustomTheme = {
      id: slug,
      name: `Custom Theme ${themes.customs.length + 1}`,
      base: basePreset,
      tokens: { color: {} },
    };
    if (engine.saveTheme) {
      await engine.saveTheme(created);
      await engine.set({ theme: slug });
      setEditingTheme(created);
    }
  };

  const updateCustomColor = async (colorKey: string, value: string) => {
    if (!editingTheme || !engine.saveTheme) return;
    const nextColors = { ...(editingTheme.tokens.color ?? {}), [colorKey]: value };
    const next: CustomTheme = { ...editingTheme, tokens: { ...editingTheme.tokens, color: nextColors } };
    setEditingTheme(next);
    await engine.saveTheme(next);
  };

  const deleteActiveCustom = async () => {
    if (!editingTheme || !engine.deleteTheme) return;
    const id = editingTheme.id;
    setEditingTheme(null);
    await engine.deleteTheme(id);
  };

  const runSelfAction = async (mode: 'check' | 'build', reloadAfter = false) => {
    setBuildBusy(mode);
    setBuildResult(null);
    try {
      const res = await api.invoke('app:selfBuild', mode);
      setBuildResult(res);
      if (res.ok && reloadAfter) await api.invoke('app:reloadRenderer');
    } finally {
      setBuildBusy(null);
    }
  };

  const generateArchBoard = async () => {
    const target = 'ARCHITECTURE.canvas' as WsPath;
    const res = await api.invoke('app:generateSelfCanvas', target);
    if (res.ok) {
      await onRefreshTree?.();
      onOpenFile?.(target);
    }
  };

  const allCommands = registry?.listAll?.() ?? registry?.list() ?? [];
  const keyOverrides = settings.keymap ?? {};
  /** What each command is bound to now: a default whose keys an override took shows as unbound. */
  const keymapInForce = effectiveKeymap(defaultKeymap, keyOverrides, mac);

  return (
    <div className="settings" data-testid="settings-view">
      <div className="settings__tabs" role="tablist" aria-label="Settings">
        {(['display', 'general', 'ai', 'sync'] as const).map((id) => (
          <button key={id} type="button" role="tab" id={`settings-tab-${id}`} aria-selected={page === id} aria-controls="settings-page"
            data-testid={`settings-tab-${id}`} onClick={() => setPage(id)}>
            {id === 'display' ? 'Display' : id === 'sync' ? 'Sync' : id === 'ai' ? 'AI' : 'General'}
          </button>
        ))}
      </div>
      <div id="settings-page" role="tabpanel" aria-labelledby={`settings-tab-${page}`}>
      {page === 'sync' && <SyncSettings buffers={buffers} key={sessionId} sessionId={sessionId} />}
      {page === 'ai' && <LlmSettings sessionId={sessionId} onRefreshTree={onRefreshTree} />}
      {/* General: self-editing studio */}
      {page === 'general' && selfStatus?.available && (
        <section className="settings__section settings__section--wide">
          <div className="settings__banner-head">
            <h2 className="settings__heading">Self-Editing & Live App Studio</h2>
            {selfStatus.isSelfWorkspace && <span className="settings__pill">Self-Hosting Active</span>}
          </div>
          <p className="settings__note">
            {`Runtime: ${selfStatus.blockCount} modular blocks · ${selfStatus.contractCount} contract files · ${selfStatus.themeCount} preset themes · Node ${selfStatus.nodeVersion} · Electron ${selfStatus.electronVersion}`}
          </p>
          <div className="settings__actions">
            {selfStatus.available && !selfStatus.isSelfWorkspace && (
              <button
                type="button"
                className="settings__btn settings__btn--primary"
                onClick={() => void api.invoke('access:openSelfSource')}
              >
                {`Open App Source (${selfStatus.rootLabel || 'Notes_App'})`}
              </button>
            )}
            <button type="button" className="settings__btn" onClick={() => void generateArchBoard()}>
              Generate Live ARCHITECTURE.canvas
            </button>
            {selfStatus.available && (
              <>
                <button
                  type="button"
                  className="settings__btn"
                  disabled={buildBusy !== null}
                  onClick={() => void runSelfAction('check', false)}
                >
                  {buildBusy === 'check' ? 'Checking Types & Docs…' : 'Verify Self (Types + Docs)'}
                </button>
                <button
                  type="button"
                  className="settings__btn settings__btn--primary"
                  disabled={buildBusy !== null}
                  onClick={() => void runSelfAction('build', true)}
                >
                  {buildBusy === 'build' ? 'Building & Reloading…' : 'Rebuild Self & Hot-Reload UI'}
                </button>
              </>
            )}
          </div>
          {buildResult && (
            <div className={`settings__log${buildResult.ok ? ' is-ok' : ' is-err'}`}>
              <div className="settings__log-head">
                <strong>{buildResult.ok ? 'Self-Check / Build Succeeded' : 'Self-Check / Build Reported Issues'}</strong>
                <span>{`${(buildResult.durationMs / 1000).toFixed(2)}s`}</span>
              </div>
              <pre>{buildResult.log}</pre>
            </div>
          )}
        </section>
      )}

      {page === 'display' && <>
      {/* Display: theme gallery and custom theme builder */}
      <section className="settings__section settings__section--wide">
        <h2 className="settings__heading">Theme & Visual Tokens</h2>
        <label className="settings__row">
          <span>Active Theme</span>
          <select data-testid="settings-theme" value={settings.theme} onChange={(e) => void engine.set({ theme: e.target.value })}>
            {themes.presets.map((p) => (
              <option key={p} value={p}>
                {p[0]!.toUpperCase() + p.slice(1)}
              </option>
            ))}
            {themes.customs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <div className="settings__theme-grid">
          {themes.presets.map((p) => {
            const palette = tokensCfg.themes[p]?.color ?? {};
            return (
              <button
                key={p}
                type="button"
                className={`settings__theme-card${settings.theme === p ? ' is-active' : ''}`}
                onClick={() => {
                  setEditingTheme(null);
                  void engine.set({ theme: p });
                }}
              >
                <span className="settings__theme-name">{p[0]!.toUpperCase() + p.slice(1)}</span>
                <span className="settings__theme-dots">
                  {(['bg', 'surface-raised', 'accent', 'canvas-6'] as const).map((k) => (
                    <span key={k} className="settings__dot" style={{ backgroundColor: String(palette[k] ?? '') }} />
                  ))}
                </span>
              </button>
            );
          })}
          {themes.customs.map((c) => {
            const basePalette = tokensCfg.themes[c.base]?.color ?? {};
            const merged = { ...basePalette, ...(c.tokens.color ?? {}) };
            return (
              <button
                key={c.id}
                type="button"
                className={`settings__theme-card${settings.theme === c.id ? ' is-active' : ''}`}
                onClick={() => {
                  setEditingTheme(c);
                  void engine.set({ theme: c.id });
                }}
              >
                <span className="settings__theme-name">{`★ ${c.name}`}</span>
                <span className="settings__theme-dots">
                  {(['bg', 'surface-raised', 'accent', 'canvas-6'] as const).map((k) => (
                    <span key={k} className="settings__dot" style={{ backgroundColor: String(merged[k] ?? '') }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        <div className="settings__actions">
          <button type="button" className="settings__btn" onClick={() => void startNewCustomTheme()}>
            + New Custom Theme from Active
          </button>
          <button type="button" className="settings__btn" onClick={() => void engine.reloadThemes()}>
            Reload Themes Folder
          </button>
          {editingTheme && (
            <button type="button" className="settings__btn settings__btn--danger" onClick={() => void deleteActiveCustom()}>
              {`Delete "${editingTheme.name}"`}
            </button>
          )}
        </div>

        {editingTheme && (
          <div className="settings__studio-box">
            <div className="settings__row">
              <span>Theme Name</span>
              <input
                type="text"
                value={editingTheme.name}
                onChange={(e) => {
                  const next = { ...editingTheme, name: e.target.value };
                  setEditingTheme(next);
                  void engine.saveTheme?.(next);
                }}
              />
            </div>
            <div className="settings__row">
              <span>Base Preset</span>
              <select
                value={editingTheme.base}
                onChange={(e) => {
                  const next = { ...editingTheme, base: e.target.value };
                  setEditingTheme(next);
                  void engine.saveTheme?.(next);
                }}
              >
                {themes.presets.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div className="settings__color-grid">
              {EDITABLE_COLOR_KEYS.map(({ key, label }) => {
                const baseVal = String(tokensCfg.themes[editingTheme.base]?.color?.[key] ?? '');
                const curVal = String(editingTheme.tokens.color?.[key] ?? baseVal);
                return (
                  <label key={key} className="settings__color-item">
                    <span>{label}</span>
                    <div className="settings__color-inputs">
                      {isHex6(curVal) && (
                        <input type="color" value={curVal} onChange={(e) => void updateCustomColor(key, e.target.value)} />
                      )}
                      <input type="text" value={curVal} onChange={(e) => void updateCustomColor(key, e.target.value)} />
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="settings__note">
          Custom themes are saved as plain JSON in <code>{themes.folder}</code>.
        </div>
      </section>

      <section className="settings__section" data-testid="settings-interface">
        <h2 className="settings__heading">Interface</h2>
        <label className="settings__row">
          <span>Sidebar modes</span>
          <select data-testid="settings-view-modes" value={settings.viewModes ?? 'both'}
            onChange={(e) => void engine.set({ viewModes: e.target.value as ViewModes })}>
            <option value="workspace">Workspace only</option>
            <option value="notebook">Notebook only</option>
            <option value="both">Workspace and Notebook, with a switch</option>
          </select>
        </label>
        <p className="settings__note">Workspace is the file tree, tabs and splits. Notebook is a quiet two-column binder with one page at a time.</p>
        <label className="settings__row">
          <span>Preset</span>
          <select data-testid="settings-interface-preset" value={settings.interfacePreset ?? 'power'}
            onChange={(e) => void engine.set({ interfacePreset: e.target.value as InterfacePreset })}>
            <option value="calm">Calm</option>
            <option value="power">Power</option>
            {settings.interfacePreset === 'custom' && <option value="custom">Custom</option>}
          </select>
        </label>
        <p className="settings__note">Calm keeps word count, links and external changes and hides specialist controls. Power shows everything. Changing any control below makes it Custom.</p>
        <h3 className="settings__subheading">Editor footer</h3>
        <PartToggle settings={settings} engine={engine} part="showWordCount" label="Word count" />
        <PartToggle settings={settings} engine={engine} part="showTokenCount" label="Token count (o200k_base, counted locally; other models count differently)" />
        <PartToggle settings={settings} engine={engine} part="showCursorPosition" label="Line and column (Ln, Col)" />
        <h3 className="settings__subheading">Pane header</h3>
        <PartToggle settings={settings} engine={engine} part="showContextButton" label="Context button (preview and copy a file as context)" />
        <PartToggle settings={settings} engine={engine} part="showMakeTask" label="Make task button" />
        <h3 className="settings__subheading">Sidebar</h3>
        <PartToggle settings={settings} engine={engine} part="showTerminalButton" label="New terminal button" />
        <PartToggle settings={settings} engine={engine} part="showRecentOperations" label="Recent Operations" />
        <PartToggle settings={settings} engine={engine} part="showLinksPanel" label="Links panel" />
        <PartToggle settings={settings} engine={engine} part="showExternalChanges" label="External changes counter" />
        <PartToggle settings={settings} engine={engine} part="showNearby" label="Nearby (always shown while Nearby is on)" />
      </section>
      <section className="settings__section">
        <h2 className="settings__heading">File tree</h2>
        <FileIconPicker value={settings.fileIconTheme ?? 'default'} onChange={(fileIconTheme) => void engine.set({ fileIconTheme })} />
        <label className="settings__row">
          <input type="checkbox" data-testid="settings-hidden-files" checked={settings.showHiddenFiles === true}
            onChange={(e) => void engine.set({ showHiddenFiles: e.target.checked })} />
          <span>Show hidden files and folders (names starting with a dot)</span>
        </label>
        <label className="settings__row">
          <span>File extensions</span>
          <select data-testid="settings-file-extensions" value={settings.fileExtensions ?? 'inline'}
            onChange={(e) => void engine.set({ fileExtensions: e.target.value as AppSettings['fileExtensions'] })}>
            <option value="inline">In filename (filename.txt)</option>
            <option value="hidden">Hidden (filename)</option>
            <option value="tag">Right-aligned tag (filename [txt])</option>
          </select>
        </label>
        <label className="settings__row">
          <span>Sort files</span>
          <select data-testid="settings-tree-sort" value={settings.treeSort ?? 'name'}
            onChange={(e) => void engine.set({ treeSort: e.target.value as AppSettings['treeSort'] })}>
            <option value="name">By name (A to Z)</option>
            <option value="modified">Date modified (newest first)</option>
            <option value="created">Date created or added (newest first)</option>
            <option value="manual">Manual (drag to arrange)</option>
          </select>
        </label>
      </section>

      {/* 3. Typography */}
      <section className="settings__section">
        <h2 className="settings__heading">Typography &amp; layout</h2>
        <label className="settings__row">
          <span>Header size</span>
          <select data-testid="settings-header-size" value={settings.headerSize ?? 'compact'}
            onChange={(e) => void engine.set({ headerSize: e.target.value as AppSettings['headerSize'] })}>
            <option value="compact">Compact</option>
            <option value="standard">Standard</option>
            <option value="large">Large</option>
          </select>
        </label>
        <label className="settings__row">
          <span>Markdown heading size</span>
          <input type="range" data-testid="settings-heading-scale" min={min} max={max} step={SCALE_STEP}
            value={settings.headingScale ?? 1} onChange={(e) => void engine.set({ headingScale: Number(e.target.value) })} />
          <span className="settings__value">{Math.round((settings.headingScale ?? 1) * 100)}%</span>
        </label>
        <label className="settings__row">
          <span>Canvas border thickness</span>
          <select data-testid="settings-canvas-border" value={settings.canvasBorder ?? ''}
            onChange={(e) => void engine.set({ canvasBorder: e.target.value === '' ? undefined : Number(e.target.value) })}>
            <option value="">Theme default</option>
            {[0, 1, 2, 3, 4, 5, 6].map((width) => <option key={width} value={width}>{width ? width + ' px' : 'None'}</option>)}
          </select>
        </label>
        <label className="settings__row">
          <input type="checkbox" data-testid="settings-markdown-toolbar" checked={settings.showMarkdownToolbar !== false}
            onChange={(e) => void engine.set({ showMarkdownToolbar: e.target.checked })} />
          <span>Markdown formatting toolbar</span>
        </label>
        <FontField label="Interface font" value={t.uiFont} onCommit={(uiFont) => void engine.set({ typography: { ...t, uiFont } })} />
        <FontField label="Monospace font" value={t.monoFont} onCommit={(monoFont) => void engine.set({ typography: { ...t, monoFont } })} />
        <label className="settings__row">
          <span>Text size</span>
          <input
            type="range"
            data-testid="settings-scale"
            min={min}
            max={max}
            step={SCALE_STEP}
            value={t.scale}
            onChange={(e) => void engine.set({ typography: { ...t, scale: Number(e.target.value) } })}
          />
          <span className="settings__value">{`${Math.round(t.scale * 100)}%`}</span>
        </label>
      </section>

      </>}
      {page === 'general' && <>
      {/* General: saving, editing and this workspace */}
      <section className="settings__section">
        <h2 className="settings__heading">Saving & Editing</h2>
        <label className="settings__row">
          <input type="checkbox" data-testid="settings-vim" checked={settings.vimKeybindings === true}
            onChange={(e) => void engine.set({ vimKeybindings: e.target.checked })} />
          <span>Use Vim keybindings in Markdown, plain text and code editors</span>
        </label>
        <label className="settings__row">
          <input type="checkbox" data-testid="settings-format-tables" checked={settings.formatTables === true}
            onChange={(e) => void engine.set({ formatTables: e.target.checked })} />
          <span>Tidy Markdown tables: line up pipes and dashes in the file when you leave a table, so it reads as a grid in Text view too</span>
        </label>
        <label className="settings__row">
          <span>Save mode</span>
          <select
            data-testid="settings-autosave"
            value={settings.autoSave === false ? 'manual' : 'auto'}
            onChange={(e) => void engine.set({ autoSave: e.target.value === 'auto' })}
          >
            <option value="auto">Auto-Save (Debounced)</option>
            <option value="manual">Manual Save (Mod+S)</option>
          </select>
        </label>
        <p className="settings__note">
          {settings.autoSave === false
            ? 'Manual Save active: edits stay in memory until you press Save (Mod+S) or Save All (Mod+Alt+S). Revert and unsaved-close warnings are enabled.'
            : 'Auto-Save active: edits write atomically after quiet typing, checking mtime and recording History first.'}
        </p>
        <h2 className="settings__heading">This workspace</h2>
        <label className="settings__row">
          <input
            type="checkbox"
            checked={links === true}
            disabled={links === null}
            onChange={(e) => {
              setLinks(e.target.checked);
              void api.invoke('appState:set', workspaceId, AUTO_UPDATE_LINKS_KEY, e.target.checked);
            }}
          />
          <span>Update links when a file is renamed or moved, without asking</span>
        </label>
      </section>

      <HistorySettings settings={settings} engine={engine} />
      <OpeningSettings settings={settings} engine={engine} />
      <UpdateSettings />
      <AgentSettings sessionId={sessionId} refresh={onRefreshTree} />

      {/* 5. Live Keymap & Shortcut Recorder */}
      {allCommands.length > 0 && (
        <section className="settings__section settings__section--wide">
          <div className="settings__banner-head">
            <h2 className="settings__heading">Keyboard Shortcuts</h2>
            {Object.keys(keyOverrides).length > 0 && (
              <button type="button" className="settings__link" onClick={() => void engine.set({ keymap: {} })}>
                Reset All Shortcuts
              </button>
            )}
          </div>
          <div className="settings__keymap">
            {allCommands.map((cmd) => {
              const rawBinding = keymapInForce[cmd.id] ?? '';
              const isRecording = recordingCmd === cmd.id;
              return (
                <div key={cmd.id} className="settings__keymap-row">
                  <span>{cmd.title}</span>
                  <div className="settings__keymap-controls">
                    {isRecording ? (
                      <input
                        className="settings__recorder"
                        autoFocus
                        readOnly
                        value="Press key chord… (Esc cancels)"
                        onBlur={() => setRecordingCmd(null)}
                        onKeyDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.key === 'Escape') {
                            setRecordingCmd(null);
                            return;
                          }
                          const chord = formatRecordedBinding(e, mac);
                          if (chord) {
                            setRecordingCmd(null);
                            void engine.set({ keymap: { ...keyOverrides, [cmd.id]: chord } });
                          }
                        }}
                      />
                    ) : (
                      <code className="settings__kbd">{rawBinding || 'Unbound'}</code>
                    )}
                    <button type="button" className="settings__btn" onClick={() => setRecordingCmd(isRecording ? null : cmd.id)}>
                      {isRecording ? 'Cancel' : 'Rebind'}
                    </button>
                    {keyOverrides[cmd.id] && (
                      <button
                        type="button"
                        className="settings__link"
                        onClick={() => {
                          const next = { ...keyOverrides };
                          delete next[cmd.id];
                          void engine.set({ keymap: next });
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
      </>}
      </div>
    </div>
  );
}

function UpdateSettings() {
  const [downloads, setDownloads] = useState<ReleaseDownload[]>([]);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const check = async () => {
    setChecking(true);
    setMessage('');
    setDownloads([]);
    try {
      const { installed, published, downloads } = await api.invoke('app:checkUpdate');
      setDownloads(downloads);
      if (!published) setMessage('Could not reach the release. Check your connection and try again.');
      else if (!installed) setMessage(`Published build ${published.slice(0, 7)}. This local build has no release ID.`);
      else if (installed === published) setMessage(`You’re up to date (build ${installed.slice(0, 7)}).`);
      else setMessage(`Build ${published.slice(0, 7)} is available. You have ${installed.slice(0, 7)}. Download the release to update.`);
    } catch {
      setMessage('Could not check for updates. Try again later.');
    } finally {
      setChecking(false);
    }
  };
  return (
    <section className="settings__section">
      <h2 className="settings__heading">Updates</h2>
      <p className="settings__note">Check GitHub for the latest alpha on demand. No workspace data is sent. Downloads open in your browser. Install the update manually.</p>
      <div className="settings__row">
        <button className="settings__btn" type="button" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check for updates'}
        </button>
        {downloads.map(({ label, url }) => (
          <button key={url} className="settings__btn" type="button" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>{label}</button>
        ))}
        <button className="settings__btn" type="button" onClick={() => window.open('https://github.com/Chris-Davisson/Notes_App/releases/tag/v0.0.1', '_blank', 'noopener,noreferrer')}>View downloads</button>
      </div>
      <p className="settings__note" role="status">{message}</p>
    </section>
  );
}

function HistorySettings({ settings, engine }: { settings: AppSettings; engine: ThemeEngine }) {
  const current = settings.historyLimits ?? defaultLimits();
  const [draft, setDraft] = useState(current);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const changed = limitKeys.some(key => current[key] !== draft[key]);
  const shrinking = limitKeys.some(key => draft[key] < current[key]);
  return (
    <details className="settings__section" data-testid="history-limits">
      <summary className="settings__heading">History limits (advanced)</summary>
      <p className="settings__note">Limits apply separately to each workspace. Saved versions use disk space. Editor, operation and Trash histories use estimated memory and clear when you close the workspace.</p>
      <form onSubmit={async event => {
        event.preventDefault();
        if (!changed || saving || !cleanLimits(draft)) return;
        setSaving(true);
        try {
          await engine.set({ historyLimits: draft });
          setMessage('History limits saved.');
        } catch {
          setMessage('Could not apply history limits. Check your settings and try again.');
        } finally {
          setSaving(false);
        }
      }}>
        {limitKeys.map(key => (
          <label key={key} className="settings__row">
            <span>{limitFields[key].label} ({key === 'reviewPaths' ? 'paths' : 'MiB'})</span>
            <input type="number" data-testid={'history-' + key} required min={1} max={limitFields[key].max} step={1}
              disabled={saving} value={Number.isNaN(draft[key]) ? '' : draft[key]}
              onChange={e => { setMessage(''); setDraft({ ...draft, [key]: e.target.valueAsNumber }); }} />
          </label>
        ))}
        <p className="settings__note">Undo has no step limit. Open and inactive editors share one undo budget. Inactive histories go first. An open editor may lose its entire undo stack when the limit is exceeded. The latest saved version of each file stays even if the total exceeds the limit.</p>
        {shrinking && <p role="alert" className="settings__note">Lower limits can permanently remove older history as soon as you apply them.</p>}
        <div className="settings__row">
          <button className="settings__btn settings__btn--primary" disabled={saving || !changed || !cleanLimits(draft)} type="submit">Apply limits</button>
          <button className="settings__btn" disabled={saving} type="button" onClick={() => { setDraft(defaultLimits()); setMessage(''); }}>Use defaults</button>
          <span role="status">{message}</span>
        </div>
      </form>
    </details>
  );
}

function OpeningSettings({ settings, engine }: { settings: AppSettings; engine: ThemeEngine }) {
  const [ext, setExt] = useState('md');
  const file = 'example.' + ext;
  const rule = viewRuleFor(file);
  const defaults = settings.defaultViews ?? {};
  const choose = (value: string) => {
    const defaultViews = { ...defaults };
    if (value) defaultViews[ext] = value as ViewMode;
    else delete defaultViews[ext];
    void engine.set({ defaultViews });
  };
  return (
    <section className="settings__section">
      <h2 className="settings__heading">Default views</h2>
      <p className="settings__note">Choose how each file type opens. Existing tabs keep their view. Automatic follows note properties and the app’s built-in defaults.</p>
      <label className="settings__row">
        <span>File type</span>
        <select value={ext} onChange={(event) => setExt(event.target.value)}>
          {configurableExtensions.map((key) => <option key={key} value={key}>.{key}{defaults[key] ? ' · ' + viewLabelFor('file.' + key, defaults[key]) : ''}</option>)}
        </select>
      </label>
      <label className="settings__row">
        <span>Open .{ext} in</span>
        <select data-testid="default-view" value={defaults[ext] ?? ''} onChange={(event) => choose(event.target.value)}>
          <option value="">Automatic</option>
          {rule.allowed.map((view) => <option key={view} value={view}>{viewLabelFor(file, view)}</option>)}
        </select>
      </label>
      <h2 className="settings__heading">Play on open</h2>
      <p className="settings__note">Applies when you open a file directly. Restored tabs and embedded media stay paused.</p>
      <label className="settings__row">
        <input type="checkbox" checked={!!settings.playAudioOnOpen} onChange={(e) => void engine.set({ playAudioOnOpen: e.target.checked })} />
        <span>Play audio on open</span>
      </label>
      <label className="settings__row">
        <input type="checkbox" checked={!!settings.playVideoOnOpen} onChange={(e) => void engine.set({ playVideoOnOpen: e.target.checked })} />
        <span>Play video on open</span>
      </label>
    </section>
  );
}

function PartToggle({ settings, engine, part, label }: { settings: AppSettings; engine: ThemeEngine; part: InterfacePart; label: string }) {
  return (
    <label className="settings__row">
      <input type="checkbox" data-testid={`settings-${part}`} checked={shows(settings, part)}
        onChange={(e) => void engine.set({ [part]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
}

function FontField({ label, value, onCommit }: { label: string; value: string | null; onCommit(v: string | null): void }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  const commit = () => (draft.trim() || null) !== value && onCommit(draft.trim() || null);
  return (
    <label className="settings__row">
      <span>{label}</span>
      <input type="text" value={draft} placeholder="Theme default" onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}
