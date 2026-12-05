# theme-engine

> **Owning phase: Phase 3.** Process: renderer (settings store in main).

## Purpose

Applies the chosen theme and typography at run time as CSS custom properties on the root, over the tokens compiled at build. The Settings tab.

## Contract

[`src/contracts/theme-engine.ts`](../../contracts/theme-engine.ts) (`settings:*` channels)

## Dependencies

config (`tokens.json`, `fontScaleRange`); `src/main/settings.ts` in main

## Budget rows owned

none

## Notes

- A preset (a `config/tokens.json` theme) is only `data-theme` on the root: the compiled `tokens.css` already has its values. A custom theme is its base preset plus inline custom-property overrides. Typography sets the UI and monospace font stacks and multiplies every font-size token by the scale. No component reads a theme; they read the same `var(--…)` as before.
- Settings live in app data, not a workspace (decision 5): `settings.json` for theme, typography and the sidebar's width (null: the `size.sidebar-width` token; main clamps it to `sidebarWidthRange`), and `themes/*.json` for custom themes (`{ name, base, tokens: { <group>: { <key>: value } } }`, the shape of a `tokens.json` theme). main keeps only overrides of tokens that exist, with values free of `;{}<>`, and clamps the scale to `fontScaleRange`. Every change is broadcast as `settings:changed`, so the window follows edits made elsewhere.
- The engine starts before the first render (with `app:getInfo`), so a saved theme paints on the first frame.
- Scrollbars are styled once in `styles/base.css` (`::-webkit-scrollbar`, the `scrollbar*` size and colour tokens). Monaco's and xterm.js's own sliders take the same colour tokens.
- Monaco follows the tokens: code-view reads the computed colors and fonts, and a `MutationObserver` on the root's `style` and `data-theme` redefines its theme and updates every editor's font.
- `SettingsView.tsx`: visual gallery of all six preset themes and custom themes, live custom-theme builder (`settings:saveTheme`, `settings:deleteTheme`), UI and monospace fonts, scale, workspace link-rewrite switch (`refs.autoUpdateLinks`), live keyboard shortcut recorder (`settings.keymap`), and self-hosting / live self-rebuild controls (`app:selfStatus`, `access:openSelfSource`, `app:generateSelfCanvas`, `app:selfBuild`, `app:reloadRenderer`).

## Tests

`theme-engine.test.ts`: a preset sets only `data-theme`; a custom theme overrides tokens on its preset and typography scales every font size; a token override changes the computed property with no component change. `src/main/settings.test.ts`: defaults, merge, clamp (scale and sidebar width), persistence, and custom-theme validation.
