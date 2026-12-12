# command-palette

> **Process:** renderer.

## Purpose

Central command registry, configurable hotkeys, and fuzzy command/file palettes.

## Contract

[`src/contracts/command-palette.ts`](../../contracts/command-palette.ts)

## Dependencies

config (`keymap` in `config/behavior.json`); commands registered by `app-shell`, `markdown-view`, `rich-editor`, `pane-layout`, and `theme-engine`

## Budget rows owned

none

## Notes

- `registry.ts` (parsing and matching in `src/shared/keymap`, shared with main for hotkeys pressed inside Live Web / PDF / YouTube frames): bindings join `Mod`, `Ctrl`, `Alt`, `Shift` and a key (`Mod` = Cmd on macOS, Ctrl elsewhere). Letters, digits, and punctuation match by `event.code` so `Mod+\` and `Mod+,` work across keyboard layouts and with Shift held. `register` returns an unregister callback; `dispatch(event)` runs the first enabled matching command.
- `app-shell` dispatches in the capture phase on `window`, so app hotkeys take priority over Monaco, CodeMirror, terminals, and boards. Main forwards keymap hotkeys from focused iframes via `web:key`. No Windows/Linux app menu accelerators shadow these bindings.
- `CommandPalette.tsx`: `Mod+Shift+P` lists enabled commands with bindings; `Mod+P` lists workspace files. Both rank via `fuzzyScore` and cap display at 50 rows.
- `setKeymap(map)` applies runtime hotkey overrides from `settings.keymap` (edited via `SettingsView`).

## Tests

`registry.test.ts`: dispatch by id and hotkey with `enabled()`, `Mod` on macOS, binding parsing, fuzzy scoring.
