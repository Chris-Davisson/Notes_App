# code-view

> **Owning phase: Phase 1.** Process: renderer.

## Purpose

Monaco editor bound to one buffer.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (CodeViewProps)

## Dependencies

buffer-store

## Budget rows owned

`openNote`, `enterCardMonaco` — values in `config/budgets.json`.

## Notes

- `viewKey` (the tab id, or the card) keys the saved view state, so two editors on one file keep their own scroll and selection; it survives switching tabs.
- An editor follows edits made in another view of the same buffer (another tab, a board's text, a CSV table's source) through buffer-store `changed` events, applied like a reload so they are not taken as user edits.
- `monaco.ts` was written fresh, not ported; compared with StrataCanvas `src/monacoSetup.ts` on 2026-12-04, which loads every language worker and a hard-coded theme, so nothing was taken (Phase 1 doc, StrataCanvas comparison).
- `monaco.ts` defines the Monaco theme from the computed token colors and reads fonts from `--font-mono` and the font-size tokens (`editorOptions()`); a `MutationObserver` on the root's `style` and `data-theme` redefines the theme and updates every open editor when theme-engine changes them.
- A search result's line arrives through `onReveal` (view-renderers `reveal.ts`): the caret moves there and the line is centred.
- Entered code cards on a board mount the same view with `autoFocus` (whiteboard-view `renderCardEditor`); leaving the card disposes the editor.
- `colorizeLines(text, path)` in `monaco.ts` colours a board code card's text with `monaco.editor.colorize` in the same theme, one HTML string per line, cached by theme version, language and text (Phase 5 decision 32).

## Tests

`code-view.test.ts`: reload keeps view state, clears undo, and is not taken as a user edit.
