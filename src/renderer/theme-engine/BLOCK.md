# theme-engine

> **Process:** renderer (settings store in main).

## Purpose

Applies active theme tokens and typography as CSS custom properties on `:root`, manages custom themes and app settings, and renders the Settings tab.

## Contract

[`src/contracts/theme-engine.ts`](../../contracts/theme-engine.ts) (`settings:*` channels)

## Dependencies

config (`tokens.json`, `fontScaleRange`), `src/main/settings.ts`

## Budget rows owned

none

## Notes

`src/renderer/styles/base.css` derives common control, section and header heights, gaps, gutters, rules and focus styling from the active tokens. `scripts/desktop/layout.mjs` checks each preset and both ends of `fontScaleRange`.

- Preset themes (`dark`, `light`, `obsidian`, `nord`, `solarized`, `cyberpunk` in `config/tokens.json`) switch via `data-theme` on `:root` against compiled `tokens.css`. Custom themes apply inline custom-property overrides on top of their base preset. Typography sets UI/mono font stacks and multiplies every font-size token by `scale`. Components read only CSS `var(--…)` tokens.
- Settings live app-wide in app data (`settings.json` + `themes/*.json`): theme, typography, `sidebarWidth` (clamped to `sidebarWidthRange`), `autoSave` (default `true`), `viewModes` (`'both'` with the sidebar switch by default, `'workspace'` or `'notebook'`), `shellMode` (the last mode chosen, used only with both; `shellModeOf` resolves the mode in force), optional interface parts (`INTERFACE_PARTS`: word count, token count, Ln/Col, Context, Make task, terminal button, Recent Operations, Links, External changes, Nearby; set by `interfacePreset` — Calm, Power, or Custom stored part by part — and read with `shows` or `useShows`), and `keymap` overrides. Main validates token overrides (rejecting `;{}<>`), clamps `scale` to `fontScaleRange`, and broadcasts `settings:changed`.
- Starts alongside `app:getInfo` before first paint so the saved theme renders on frame 1.
- Scrollbars are styled once in `src/renderer/styles/base.css` using `--color-scrollbar-*` tokens; Monaco and `xterm.js` follow the same tokens.
- `SettingsView.tsx`: three pages, **Display** (themes, *Interface*: sidebar modes and which optional parts show, file tree, typography), **General** (self-hosting, saving and editing, this workspace, per-extension default views, audio and video playback, manual update checks, AI agents, keyboard shortcuts) and **Sync** (pausing and resuming the local network listener, pairing, cloud folder creation, manual pull, push and two-way sync, cloning into a new directory and explicit linking via `SyncSettings.tsx` and `CloneWorkspace.tsx`). It reopens on the page last shown. Preset & custom theme gallery, live custom-theme builder (`settings:saveTheme`, `settings:deleteTheme`), typography & scale controls, Auto-Save / Manual Save toggle, sidebar modes, workspace link-rewrite toggle (`refs.autoUpdateLinks`), live keyboard shortcut recorder (`settings.keymap`), and self-hosting controls (`app:selfStatus`, `access:openSelfSource`, `app:generateSelfCanvas`, `app:selfBuild`, `app:reloadRenderer`).

- `AgentSettings.tsx` previews, creates or copies the workspace guide. It controls session-only MCP access and client configuration through `agent-support`. Enabling sharing starts in read-only mode. Users can extend access to creating Pages or to document edits and linked tasks. These controls are independent of app-wide settings.

## Tests

`theme-engine.test.ts`: preset `data-theme`, custom theme overrides, typography scaling. `src/main/settings.test.ts`: defaults, merge, clamping, persistence, custom-theme validation.
