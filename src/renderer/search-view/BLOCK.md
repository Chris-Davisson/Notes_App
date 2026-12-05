# search-view

> **Owning phase: Phase 6.** Process: renderer.

## Purpose

The Search tab (`docs/phases/phase-6-graph-search-llm-context.md` decision 6).

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`); TabContent `search` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

Mod+Shift+F (`searchWorkspace`) or the palette opens it in the active pane, one per pane. Each change of the query asks for the best 200 files, then snippets for the first 30; an answer for an older query is dropped. Results are grouped by file: name, folder, then up to three lines with the matches marked. A file row opens the file; a line opens it at that line through `requestReveal` (`src/renderer/view-renderers/reveal.ts`), which the Markdown and Code views take. Enter opens the first result. While the index builds the count says *indexing…*, and `search:ready` re-runs the query. The query survives the tab being hidden. Shown results are not re-run when files change; editing the query re-runs it.

## Dependencies

text-index (through IPC), view-renderers (reveal)

## Budget rows owned

`searchFirstResults` (with text-index).

## Tests

Covered by the `searchFirstResults` probe and the text-index tests; the view has no logic of its own beyond ordering answers.
