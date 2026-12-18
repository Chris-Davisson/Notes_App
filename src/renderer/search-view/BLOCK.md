# search-view

> **Process:** renderer.

## Purpose

Shows saved-text matches grouped by file, highlighted snippets, indexing status and the control to retry an unavailable search.

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`, `search:failed`, `search:retry`); `TabContent` `search` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

The sidebar, `Mod+Shift+F` (`searchWorkspace`) or the Command Palette opens Search. A query fetches the best 200 files and snippets for the first 30. Enter opens the first result only for the current query. Markdown and Code reveal lines. Spatial matches carry a node or edge id. Kanban matches use card source lines. Partial phrase results offer Check all files. The view reruns the current query on `search:ready` and `search:failed`. When a result has `unavailable` set, the view shows **Search unavailable** and **Retry**. Retry invokes `search:retry` and refreshes the query. Returning to Search restores the query and scrolls the selected result into view. Each workspace has its own selection for the lifetime of the window.

## Dependencies

text-index (through IPC), view-renderers (reveal)

## Budget rows owned

`searchFirstResults` (with `text-index`) — values in `config/budgets.json`.

## Tests

Covered by `src/main/text-index/text-index.test.ts` and the `searchFirstResults` probe.
