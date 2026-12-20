# code-view

> **Process:** renderer.

## Purpose

Uses Monaco for plain text, code, raw source views and entered board code cards. Supported source tabs also have a CodeMirror fallback.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`CodeViewProps`)

## Dependencies

buffer-store

## Budget rows owned

`openNote`, `enterCardMonaco` — values in `config/budgets.json`.

## Behavior

- Text view shares a Monaco model across open panes for the same file. Switching tabs moves an edited model into the workspace's shared editor undo cache (`buffer-store/editor-history.ts`), sized by its text and edits; eviction disposes it. Reopening checks the path, text and line endings. Mismatches start a fresh undo stack. Closing the workspace disposes inactive models and each remaining editor releases its model on unmount. The CodeMirror fallback caches its history the same way and, like Markdown, keeps every undo step under the editor undo budget (`view-renderers/undo-budget.ts`). One listener counts Monaco edits per model across panes and entered file cards. When a mounted model must release history, Monaco resets the entire stack while keeping the text and restoring attached view positions.
- The [packaged tab checks](../../../scripts/desktop/markdown-tabs.mjs) cover a manual save in Text, switching to Article in another tab, Undo, Redo, lowering the live undo budget during an unsaved edit and a change made in Markdown view.

- Source tabs can fall back to CodeMirror when the primary editor fails to load. Both use the shared buffer and the offline formatter worker.
- Opening clean compact web source or JSON shows an undoable formatting preview. Opening alone leaves disk unchanged. Editing or using Format Document (Shift+Alt+F) commits the formatted text to the buffer. A pending formatter is canceled on edits, reloads, line reveals and unmount. JSON formatting preserves duplicate keys and numeric literals.

- `viewKey` (the tab id, or card) keys the saved view state, so two editors on one file keep their own scroll and selection across tab switches.
- An editor follows edits made in another view of the same buffer (another tab, a board's text, a CSV spreadsheet's source) through `buffer-store` `changed` events, applied like a reload so they are not taken as user edits.
- `monaco.ts` loads only the Monaco editor core and syntax highlighting (no heavy language-server workers) and derives its theme from the computed token colors and `--font-mono` / font-size tokens (`editorOptions()`); a `MutationObserver` on the root's `style` and `data-theme` redefines the theme and updates every open editor when `theme-engine` changes them.
- A search result's line arrives through `onReveal` (`view-renderers/reveal.ts`): the caret moves there and the line is centered.
- Entered code cards on a board mount the same view with `autoFocus` (`whiteboard-view` `renderCardEditor`); leaving the card disposes the editor.
- `colorizeLines(text, path)` in `monaco.ts` colors a board code card's preview with `monaco.editor.colorize` in the active Code view theme, one HTML string per line, cached by theme version, language, and text.

## Tests

`code-view.test.ts`: reload keeps view state, clears undo, and is not taken as a user edit.
