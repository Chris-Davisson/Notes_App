# code-view

> **Process:** renderer.

## Purpose

Monaco editor bound to one buffer. Sole view for `.txt` and code files; raw `Text` view on `.md` notes; raw `Code` view on `.html`, `.canvas`, `.page`, `.kanban`, and text-backed Data/Media files; also mounted for entered code cards on boards.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`CodeViewProps`)

## Dependencies

buffer-store

## Budget rows owned

`openNote`, `enterCardMonaco` — values in `config/budgets.json`.

## Notes

- `viewKey` (the tab id, or card) keys the saved view state, so two editors on one file keep their own scroll and selection across tab switches.
- An editor follows edits made in another view of the same buffer (another tab, a board's text, a CSV spreadsheet's source) through `buffer-store` `changed` events, applied like a reload so they are not taken as user edits.
- `monaco.ts` loads only the Monaco editor core and syntax highlighting (no heavy language-server workers) and derives its theme from the computed token colors and `--font-mono` / font-size tokens (`editorOptions()`); a `MutationObserver` on the root's `style` and `data-theme` redefines the theme and updates every open editor when `theme-engine` changes them.
- A search result's line arrives through `onReveal` (`view-renderers/reveal.ts`): the caret moves there and the line is centered.
- Entered code cards on a board mount the same view with `autoFocus` (`whiteboard-view` `renderCardEditor`); leaving the card disposes the editor.
- `colorizeLines(text, path)` in `monaco.ts` colors a board code card's preview with `monaco.editor.colorize` in the active Code view theme, one HTML string per line, cached by theme version, language, and text.

## Tests

`code-view.test.ts`: reload keeps view state, clears undo, and is not taken as a user edit.
