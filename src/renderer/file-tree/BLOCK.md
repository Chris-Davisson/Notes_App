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

Rename and move run `ops:move`, so they show in Recent Operations. Before each, the `confirmMove` option (app-shell's prompt) decides whether references are rewritten, and `afterMove` gets the operation and the old path, so rewritten buffers can be refreshed and open tabs follow the move. `refresh()` (on the handle) re-fetches entries after an operation the watcher does not report. `stat()` and `files()` give a board its live view of the workspace's files (`WhiteboardFiles`) and the file palette its list; dragging rows carries `TREE_DRAG_TYPE` and `TREE_MULTI_DRAG_TYPE`, which a board drops as file cards.

Keyboard and multi-selection (`selection.ts`, `FileTreeView.tsx`): `Click` focuses/opens, `Shift+Click` and `Shift+ArrowUp/Down/Home/End/PageUp/PageDown` select ranges, and `Cmd+Click` / `Ctrl+Click` toggle individual items (`Cmd+A` selects all; `Esc` clears multi-selection or cut clipboard). `ArrowRight` expands a folder or steps into its first child (`Option/Alt+ArrowRight` expands its entire subtree); `ArrowLeft` collapses an expanded folder or jumps to the parent folder (`Option/Alt+ArrowLeft` collapses the subtree). macOS Finder and cross-platform shortcuts: `Cmd+Backspace` / `Delete` trashes selected items, `Cmd+ArrowDown` / `Mod+O` / `Enter` opens (`Mod+Enter` opens in new tabs; `Space` previews while keeping focus in the tree), `Cmd+ArrowUp` jumps to the enclosing folder, `F2` / `Shift+Enter` / `Mod+Shift+R` renames, `Mod+D` duplicates, `Mod+C` / `Mod+X` / `Mod+V` copies/cuts/pastes into folders, `Mod+N` / `Mod+Shift+N` creates files/folders, and typing characters jumps by filename prefix (`treeDoubleClickMs`).

## Tests

`file-tree.test.ts` (model and selection): collapsed by default, folders first in natural order, expansion restored and revealed, subtree expand/collapse, incremental changes, expansion kept through a rename, 10,000-file flatten, Shift range selection, Cmd/Ctrl toggle, nested-path deduplication for batch operations, post-delete focus reconciliation, parent lookup, and type-ahead prefix matching. Virtualized rendering is measured by the `openNote` and `coldStart` probes.
