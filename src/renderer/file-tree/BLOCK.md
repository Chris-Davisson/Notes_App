# file-tree

> **Process:** renderer.

## Purpose

Virtualized workspace file tree with expansion memory, multi-selection, Finder/cross-platform keyboard navigation, and drag-and-drop; CRUD routes through `write-path` and `operation-stack`.

## Contract

[`src/contracts/file-tree.ts`](../../contracts/file-tree.ts)

## Dependencies

workspace-scanner and watcher events, write-path, operation-stack, app state

## Budget rows owned

`coldStart`, `openNote` — values in `config/budgets.json`.

## Notes

The virtualizer uses the `nav-row` size token. Each row has a file or folder icon, a single-line name and the full path on hover.

`run` returns false for a canceled or unchanged rename. Page and Kanban title editing use the outcome to keep a draft with the right file.

- Rename and move execute via `ops:move` so they appear in Recent Operations. `confirmMove` (`app-shell`'s prompt) decides whether references rewrite; `afterMove` refreshes rewritten buffers and retargets open tabs. `refresh()` re-fetches entries after watcher-suppressed operations. `stat()`, `files()`, and `entries()` (all workspace files regardless of expansion) feed boards (`WhiteboardFiles`), the file palette, and `BinderSidebar`. Dragging rows carries `TREE_DRAG_TYPE` and `TREE_MULTI_DRAG_TYPE` for dropping file embeds onto `.canvas` and `.page` views.
- `followMove` updates entries and expanded folder paths before retargeting tabs, including on undo and redo. A late listing cannot roll back that move. If a fresh listing fails, the shell shows a notice and the rename still counts as successful.
- Keyboard and multi-selection (`selection.ts`, `FileTreeView.tsx`): `Click` focuses/opens, `Shift+Click` and `Shift+ArrowUp/Down/Home/End/PageUp/PageDown` select ranges, `Cmd/Ctrl+Click` toggles items (`Cmd+A` selects all; `Esc` clears selection or cut clipboard). `ArrowRight` expands or steps into the first child (`Alt+ArrowRight` expands subtree); `ArrowLeft` collapses or jumps to parent (`Alt+ArrowLeft` collapses subtree). Shortcuts: `Cmd+Backspace` / `Delete` trash, `Cmd+ArrowDown` / `Mod+O` / `Enter` open (`Mod+Enter` new tab; `Space` preview while keeping tree focus), `Cmd+ArrowUp` parent folder, `F2` / `Shift+Enter` / `Mod+Shift+R` rename, `Mod+D` duplicate, `Mod+C`/`X`/`V` copy/cut/paste, `Mod+N` / `Mod+Shift+N` new file/folder, and type-ahead filename jump (`treeDoubleClickMs`).

## Tests

`file-tree.test.ts` (model and selection): collapsed by default, folders first in natural order, expansion restore and reveal, subtree expand/collapse, incremental updates, expansion preserved across rename, 10,000-file flatten, Shift range selection, Cmd/Ctrl toggle, nested-path deduplication, post-delete focus reconciliation, parent lookup, and type-ahead prefix matching.
