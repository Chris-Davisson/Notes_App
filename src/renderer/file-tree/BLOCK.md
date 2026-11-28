# file-tree

> **Owning phase: Phase 1.** Process: renderer.

## Purpose

Tree state, expansion memory, virtualized list; CRUD requests go to write-path or operation-stack.

## Contract

[`src/contracts/file-tree.ts`](../../contracts/file-tree.ts)

## Dependencies

workspace-scanner and watcher events, write-path, operation-stack, app state

## Budget rows owned

`coldStart`, `openNote` — values in `config/budgets.json`.

## Notes

Rename and move run `ops:move`, so they show in Recent Operations. Before each, the `confirmMove` option (app-shell's prompt) decides whether references are rewritten, and `afterMove` gets the operation and the old path, so rewritten buffers can be refreshed and open tabs follow the move. `refresh()` (on the handle) re-fetches entries after an operation the watcher does not report. `stat()` and `files()` give a board its live view of the workspace's files (`WhiteboardFiles`) and the file palette its list; a row drags its path as `TREE_DRAG_TYPE`, which a board drops as a file card. A click or Enter calls `onOpen`; a double-click (its second click is ignored) or the menu's *Open in New Tab* calls `onOpenInNewTab` (Phase 3 decision 1).

## Tests

`file-tree.test.ts` (model): collapsed by default, folders first in natural order, expansion restored and revealed, incremental changes, expansion kept through a rename, 10,000-file flatten. Virtualized rendering is measured by the `openNote` and `coldStart` probes.
