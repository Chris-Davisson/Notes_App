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

export interface AppSettings {
  /** A preset id from `config/tokens.json` or a custom theme id. */
  theme: string;
  typography: Typography;
  /** The sidebar's width in CSS px, set by dragging its edge; null keeps the `size.sidebar-width` token. Within `config/behavior.json#sidebarWidthRange`. */
  sidebarWidth: number | null;
}

export interface SettingsInvoke {
  'settings:get': { args: []; result: AppSettings };
  /** Merges and saves; returns the settings now in force. */
  'settings:set': { args: [patch: Partial<AppSettings>]; result: AppSettings };
  /** Custom themes in app data `themes/` (`folder`); files that do not validate are skipped. */
  'settings:listThemes': { args: []; result: { folder: string; themes: CustomTheme[] } };
}

export interface SettingsEvents {
  'settings:changed': [settings: AppSettings];
}
