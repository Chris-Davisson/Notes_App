# search-view

> **Process:** renderer.

## Purpose

Workspace full-text Search tab (`Mod+Shift+F`), displaying grouped file matches and highlighted snippet lines (`docs/VISION.md` Clarification 4).

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`); `TabContent` `search` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

`Mod+Shift+F` (`searchWorkspace`) or the Command Palette opens one Search tab in the active pane. Each query change fetches the top 200 files and snippets for the first 30, dropping stale out-of-order responses. Results group by file with up to three matching lines highlighted. Clicking a file opens it; clicking a line opens and reveals that line via `requestReveal` (`src/renderer/view-renderers/reveal.ts`) in Markdown and Code views. Enter opens the first result. Shows *indexing…* while the startup index builds and re-runs automatically on `search:ready`. Query state persists across tab switches.

## Dependencies

text-index (through IPC), view-renderers (reveal)

## Budget rows owned

`searchFirstResults` (with `text-index`) — values in `config/budgets.json`.

## Tests

Covered by `src/main/text-index/text-index.test.ts` and the `searchFirstResults` probe.
