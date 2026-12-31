# file-tree

> **Process:** renderer.

## Purpose

Displays a virtualized tree in Workspace mode. It tracks expanded folders, selection, order and pins, and routes file changes through `write-path` and `operation-stack`.

## Contract

[`src/contracts/file-tree.ts`](../../contracts/file-tree.ts)

## Dependencies

workspace-scanner and watcher events, write-path, operation-stack, app state

## Budget rows owned

`coldStart`, `openNote` — values in `config/budgets.json`.

## Behavior

The virtualizer uses the `nav-row` size token. Each row has one icon slot, a single-line name and the full path on hover. Files and folders share the slot, so names line up at every depth and with the Links panel; a folder's icon becomes its chevron under the pointer (or always, with folder icons off). A level indents by one icon plus `--ui-gap`, and hairline guides drop from each ancestor's icon.

`run` returns false for a canceled or unchanged rename. Page and Kanban title editing use the outcome to keep a draft with the right file.

- Rename and move execute via `ops:move` so they appear in Recent Operations. `confirmMove` (`app-shell`'s prompt) decides whether references rewrite; `afterMove` refreshes rewritten buffers and retargets open tabs. `refresh()` re-fetches entries after watcher-suppressed operations. `stat()`, `files()`, and `entries()` (all workspace files regardless of expansion) feed boards (`WhiteboardFiles`), the file palette, and `BinderSidebar`. Dragging rows carries `TREE_DRAG_TYPE` and `TREE_MULTI_DRAG_TYPE` for dropping file embeds onto `.canvas` and `.page` views.
- A Markdown preview keeps arrow navigation in the tree. The shell routes Undo and Redo to the previewed note. `runSequential` calls `onCommandStart` before running a file command.
- `followMove` updates entries and expanded folder paths before retargeting tabs, including on undo and redo. A late listing cannot roll back that move. If a fresh listing fails, the shell shows a notice and the rename still counts as successful.
- Keyboard and multi-selection (`selection.ts`, `FileTreeView.tsx`): `Click` focuses/opens, `Shift+Click` and `Shift+ArrowUp/Down/Home/End/PageUp/PageDown` select ranges, `Cmd/Ctrl+Click` toggles items (`Cmd+A` selects all; `Esc` clears selection or cut clipboard). `ArrowRight` expands or steps into the first child (`Alt+ArrowRight` expands subtree); `ArrowLeft` collapses or jumps to parent (`Alt+ArrowLeft` collapses subtree). Shortcuts: `Cmd+Backspace` / `Delete` trash, `Cmd+ArrowDown` / `Mod+O` / `Enter` open (`Mod+Enter` new tab; `Space` preview while keeping tree focus), `Cmd+ArrowUp` parent folder, `F2` / `Shift+Enter` / `Mod+Shift+R` rename, `Mod+D` duplicate, `Mod+C`/`X`/`V` copy/cut/paste, `Mod+N` / `Mod+Shift+N` new file/folder, and type-ahead filename jump (`treeDoubleClickMs`).
- The bottom-left padlock appears and applies only in Manual mode. Other sort modes preserve `treeLocked` for the next switch back. It blocks internal tree moves and reordering while keeping file rows and pinned files draggable onto canvases and pages. Menu actions remain available. In Manual order, the dotted grip uses a distinct drag type and only reorders siblings. Invalid targets and drops onto a selected row are ignored.
- Order (`arrange.ts`, Settings → Display → **Sort files**, `AppSettings.treeSort`): by name (default), date modified or date created/added (newest first; creation time is `FileStat.birthtimeMs`, falling back to modified where the file system has none), folders first in each; or **Manual**, where dragging a row onto the top or bottom of another puts it before or after (into that row's folder if it came from another), and the middle of a folder still drops into it. The dragged order is per folder in app state (`fileTree.order`); items never dragged follow, folders first, by name. A date order re-sorts a folder when a file in it changes.
- Pins: **Pin to Top** in the row menu lists files and folders in a **Pinned** group above the tree (`fileTree.pins` in app state). A pinned folder click reveals and expands it in the tree. Order and pins follow renames and moves, including whole folders.

## Tests

`arrange.test.ts`: each order, manual order with unplaced items, `reorder` before and after, order and pins following a rename, a folder move, and a date order re-sorting on change. `file-tree.test.ts` (model and selection): collapsed by default, folders first in natural order, expansion restore and reveal, subtree expand/collapse, incremental updates, expansion preserved across rename, 10,000-file flatten, Shift range selection, Cmd/Ctrl toggle, nested-path deduplication, post-delete focus reconciliation, parent lookup, and type-ahead prefix matching.
