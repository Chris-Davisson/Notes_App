# theme-engine

> **Process:** renderer (settings store in main).

## Purpose

Applies theme tokens and typography on `:root`, manages app preferences and custom themes, and renders Settings.

## Contract

[`src/contracts/theme-engine.ts`](../../contracts/theme-engine.ts) (`settings:*` channels)

## Dependencies

config (`tokens.json`, `fontScaleRange`), `src/main/settings.ts`

## Budget rows owned

none

## Behavior

`src/renderer/styles/base.css` derives common control, section and header heights, gaps, gutters, rules and focus styling from the active tokens. `scripts/desktop/layout.mjs` checks each preset and both ends of `fontScaleRange`.

- Preset themes (`dark`, `light`, `obsidian`, `nord`, `solarized`, `cyberpunk` in `config/tokens.json`) switch via `data-theme` on `:root` against compiled `tokens.css`. Custom themes apply inline custom-property overrides on top of their base preset. Typography sets UI/mono font stacks and multiplies every font-size token by `scale`. Components read only CSS `var(--…)` tokens.
- Settings live app-wide in app data (`settings.json` + `themes/*.json`): theme, typography, `sidebarWidth` (clamped to `sidebarWidthRange`), `autoSave` (default `true`), `viewModes` (`'both'` with the sidebar switch by default, `'workspace'` or `'notebook'`), `shellMode` (the last mode chosen, used only with both; `shellModeOf` resolves the mode in force), optional interface parts (`INTERFACE_PARTS`: word count, token count, Ln/Col, Context, Make task, terminal button, Recent Operations, Links, External changes, Nearby; set by `interfacePreset` — Calm, Power, or Custom stored part by part — and read with `shows` or `useShows`), and `keymap` overrides. Main validates token overrides (rejecting `;{}<>`), clamps `scale` to `fontScaleRange`, and broadcasts `settings:changed`.
- Starts alongside `app:getInfo` before first paint so the saved theme renders on frame 1.
- Scrollbars are styled once in `src/renderer/styles/base.css` using `--color-scrollbar-*` tokens; Monaco and `xterm.js` follow the same tokens.

### Settings pages

`SettingsView.tsx` reopens the last page shown.

| Page | Controls |
| --- | --- |
| Display | Themes, interface preset, sidebar modes, optional controls, file tree and typography |
| General | Saving, editing, default views, playback, workspace options, history limits, update check, AI agents and keyboard shortcuts |
| AI | Ollama and OpenAI-compatible connections, default model and reusable tasks |
| Sync | Listening, pairing, cloud copies, manual transfers, cloning and linking |

New profiles start in Notebook with Calm. Existing profiles without a preset use Power or a preserved custom mix. Both sidebar modes are available by default. The Markdown toolbar setting is independent of the preset. Active Nearby remains visible even when `showNearby` is off.

**History limits (advanced)** under General edits `AppSettings.historyLimits` (`src/shared/history-limits.ts`): saved versions on disk, editor undo, Recent Operations and Trash snapshots in MiB, and External changes in paths. Open and inactive editors share one estimated memory limit per workspace. Defaults come from `config/behavior.json`. Apply is disabled until every value is a whole number in range, and a warning shows when a value goes down, since lower limits drop history at once. Settings storage rejects an invalid patch and ignores an invalid saved value.

Self-Edit appears under General only when `app:selfStatus` reports available source in an unpackaged build. [Settings storage](../../main/settings.ts) validates saved preferences, backs up malformed files and protects unreadable originals.

- `AgentSettings.tsx` previews, creates or copies the workspace guide. It controls session-only MCP access and client configuration through `agent-support`. Enabling sharing starts in read-only mode. Users can extend access to creating Pages or to document edits and linked tasks. These controls are independent of app-wide settings.

## Tests

`theme-engine.test.ts`: preset `data-theme`, custom theme overrides, typography scaling. `src/main/settings.test.ts`: defaults, merge, clamping, persistence, custom-theme validation.
