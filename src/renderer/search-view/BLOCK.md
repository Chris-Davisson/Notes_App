# search-view

> **Owning phase: Phase 6.** Process: renderer.

## Purpose

Search in the sidebar (`docs/phases/phase-6-graph-search-llm-context.md` decision 6).

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`).

## Behavior

app-shell shows it in place of the tree when the sidebar is switched to Search (the switch, Mod+Shift+F or the palette's `searchWorkspace`, which also leaves Zen); each of those focuses the input and selects the query (`focusTick`), and Escape goes back to Files (`onLeave`). Each change of the query asks for the best 200 files, then snippets for the first 30; an answer for an older query is dropped. Results are grouped by file: name, folder, then up to three lines with the matches marked. A file row opens the file as a tree click does (`openInPlace`) and the results stay; a line opens it at that line through `requestReveal` (`src/renderer/view-renderers/reveal.ts`), which the Markdown and Code views take. Enter opens the first result. While the index builds the count says *indexing…*, and `search:ready` re-runs the query. The query survives switching back to Files. Shown results are not re-run when files change; editing the query re-runs it.

## Dependencies

text-index (through IPC), view-renderers (reveal)

## Budget rows owned

`searchFirstResults` (with text-index).

## Tests

Covered by the `searchFirstResults` probe and the text-index tests; the view has no logic of its own beyond ordering answers.
