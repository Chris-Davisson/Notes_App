# command-palette

> **Owning phase: Phase 3.** Process: renderer.

## Purpose

One registry of commands, default hotkeys, and the command and file palettes.

## Contract

[`src/contracts/command-palette.ts`](../../contracts/command-palette.ts)

## Dependencies

config (`keymap` in `config/behavior.json`); commands come from app-shell, pane-layout and theme-engine

## Budget rows owned

none

## Notes

- `registry.ts` (parsing and matching in `src/shared/keymap`, which main also uses for hotkeys pressed in a Live Web page, Phase 5 decision 9): a binding is `Mod`, `Ctrl`, `Alt`, `Shift` and a key, `+`-joined; `Mod` is Cmd on macOS and Ctrl elsewhere. Letters, digits and punctuation match by `event.code`, so `Mod+\` and `Mod+,` work on any layout and with Shift held. `register` returns an unregister function; `dispatch(event)` runs the first enabled command bound to the event and reports whether it did.
- app-shell dispatches in the capture phase on the window, so hotkeys reach the registry before Monaco or a board sees them. A key pressed in a page frame never reaches the window; main forwards keymap hotkeys from there as `web:key` and app-shell dispatches them too. The app menu leaves out accelerators that would shadow them (Ctrl+W, Ctrl+R).
- `CommandPalette.tsx`: Mod+Shift+P lists enabled commands with their bindings; Mod+P lists the tree's files. Both rank with `fuzzyScore` (consecutive runs and name matches first) and show at most 50 rows.
- No remapping UI in Phase 3 (decision 6).

## Tests

`registry.test.ts`: run by id and by hotkey with `enabled()`, Mod on macOS, binding parsing, fuzzy scores.
