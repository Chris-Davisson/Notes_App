import type { ViewMode } from './view-renderers';

/**
 * Block: theme-engine (renderer). Themes are token overrides (VISION §1,
 * "Nothing visual or tunable is hardcoded"): the build compiles
 * `config/tokens.json` to CSS custom properties, and at run time the engine
 * sets the chosen theme's and the typography's properties on the root, so no
 * component changes. Settings are app-wide, in app data (Phase 3 decision 5).
 */
/** `group → key → value`, the shape of a theme in `config/tokens.json`. */
export type TokenOverrides = Record<string, Record<string, string | number>>;

export interface CustomTheme {
  /** File name without `.json`, in app data `themes/`. */
  id: string;
  name: string;
  /** The preset it starts from (a theme in `config/tokens.json`); its overrides go on top. */
  base: string;
  tokens: TokenOverrides;
}

export interface Typography {
  /** CSS font-family lists; null keeps the token. */
  uiFont: string | null;
  monoFont: string | null;
  /** Multiplies every font-size token; 1 keeps them. Within `config/behavior.json#fontScaleRange`. */
  scale: number;
}

export type ShellMode = 'workspace' | 'notebook';

/** Which modes the sidebar offers: one alone, or both with a switch between them. */
export type ViewModes = 'workspace' | 'notebook' | 'both';

/**
 * Optional interface parts (Settings → Display → Interface). Which show comes
 * from the interface preset; only `'custom'` stores each part's value.
 */
export const INTERFACE_PARTS = [
  'showWordCount',
  'showTokenCount',
  'showCursorPosition',
  'showContextButton',
  'showMakeTask',
  'showTerminalButton',
  'showRecentOperations',
  'showLinksPanel',
  'showExternalChanges',
  'showNearby',
] as const;
export type InterfacePart = (typeof INTERFACE_PARTS)[number];

/**
 * Calm (new installs) keeps writing and trust signals and hides specialist
 * chrome; Power shows everything (settings files from before presets);
 * Custom is any other mix, stored part by part.
 */
export type InterfacePreset = 'calm' | 'power' | 'custom';
export const PRESET_PARTS: Readonly<Record<Exclude<InterfacePreset, 'custom'>, Readonly<Record<InterfacePart, boolean>>>> = {
  calm: {
    showWordCount: true,
    showTokenCount: false,
    showCursorPosition: false,
    showContextButton: false,
    showMakeTask: false,
    showTerminalButton: false,
    showRecentOperations: false,
    showLinksPanel: true,
    showExternalChanges: true,
    showNearby: false,
  },
  power: Object.fromEntries(INTERFACE_PARTS.map((part) => [part, true])) as Record<InterfacePart, boolean>,
};

/** Whether an optional interface part shows. Without a preset (settings not loaded yet), Power. */
export function shows(settings: AppSettings | null | undefined, part: InterfacePart): boolean {
  const preset = settings?.interfacePreset ?? 'power';
  if (preset !== 'custom') return PRESET_PARTS[preset][part];
  const stored = settings?.[part];
  return typeof stored === 'boolean' ? stored : PRESET_PARTS.power[part];
}

/** The mode in force: the one offered, or with both offered (the default), the one last chosen. */
export function shellModeOf(settings: AppSettings | null | undefined): ShellMode {
  const offered = settings?.viewModes ?? 'both';
  return offered === 'both' ? settings?.shellMode ?? 'workspace' : offered;
}

/** File tree order within each folder: by name, newest modified or created first, or as dragged. */
export type TreeSort = 'name' | 'modified' | 'created' | 'manual';

export interface HistoryLimits {
  editorMiB: number;
  versionsMiB: number;
  operationsMiB: number;
  trashMiB: number;
  reviewPaths: number;
}

export interface AppSettings {
  historyLimits?: HistoryLimits;
  /** A preset id from `config/tokens.json` or a custom theme id. */
  theme: string;
  typography: Typography;
  /** The sidebar's width in CSS px, set by dragging its edge; null keeps the `size.sidebar-width` token. Within `config/behavior.json#sidebarWidthRange`. */
  sidebarWidth: number | null;
  /** Whether edits save automatically after `autosaveDebounceMs` (`true` by default); `false` enables Manual Save mode. */
  autoSave?: boolean;
  showHiddenFiles?: boolean;
  fileIconTheme?: 'default' | 'color' | 'minimal' | 'none';
  fileExtensions?: 'inline' | 'hidden' | 'tag';
  /** `'name'` when absent. */
  treeSort?: TreeSort;
  treeLocked?: boolean;
  defaultViews?: Record<string, ViewMode>;
  playAudioOnOpen?: boolean;
  playVideoOnOpen?: boolean;
  vimKeybindings?: boolean;
  /** Line up a Markdown table's pipes and dashes in the file when the caret leaves it (`false` by default). */
  formatTables?: boolean;
  showTokenCount?: boolean;
  showWordCount?: boolean;
  /** Ln and Col in the editor footer. */
  showCursorPosition?: boolean;
  showContextButton?: boolean;
  showMakeTask?: boolean;
  showTerminalButton?: boolean;
  showRecentOperations?: boolean;
  showLinksPanel?: boolean;
  showExternalChanges?: boolean;
  /** The Nearby row in the sidebar footer; it shows anyway while Nearby is on. */
  showNearby?: boolean;
  /** Which interface parts show (`PRESET_PARTS`); `'custom'` stores each part. New installs get `'calm'`, older settings files `'power'`. */
  interfacePreset?: InterfacePreset;
  /** `'both'` (with the sidebar switch) when absent. */
  viewModes?: ViewModes;
  headerSize?: 'compact' | 'standard' | 'large';
  headingScale?: number;
  showMarkdownToolbar?: boolean;
  canvasBorder?: number;
  /** Shell presentation: `'workspace'` (IDE tree, tabs, splits) or `'notebook'` (calm 2-column Binder & single focused page). */
  shellMode?: ShellMode;
  /** Optional user hotkey overrides (`commandId → binding`); omitted when none are set. */
  keymap?: Record<string, string>;
}

export interface SettingsInvoke {
  'settings:get': { args: []; result: AppSettings };
  /** Merges and saves; returns the settings now in force. */
  'settings:set': { args: [patch: Partial<AppSettings>]; result: AppSettings };
  /** Custom themes in app data `themes/` (`folder`); files that do not validate are skipped. */
  'settings:listThemes': { args: []; result: { folder: string; themes: CustomTheme[] } };
  /** Saves or updates a validated custom theme file in app data `themes/`. */
  'settings:saveTheme': { args: [theme: CustomTheme]; result: { ok: boolean; themes: CustomTheme[] } };
  /** Deletes a custom theme file in app data `themes/`. */
  'settings:deleteTheme': { args: [id: string]; result: { ok: boolean; themes: CustomTheme[] } };
}

export interface SettingsEvents {
  'settings:changed': [settings: AppSettings];
}
