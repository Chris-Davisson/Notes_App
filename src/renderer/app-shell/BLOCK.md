# app-shell

> **Owning phase: Phase 1; pane shell Phase 3.** Process: renderer.

## Purpose

Composition root: the tree, pane-layout, the command registry and the theme engine. Owns which tab shows what and which buffers are open.

## Contract

[`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts) (TabContent), [`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts) (ViewServices)

## Dependencies

file-tree, pane-layout, view-renderers, command-palette, theme-engine, buffer-store, conflict-bar, history-view, broken-references, search-view, links-panel, context-bundler (through IPC)

## Budget rows owned

`coldStart` — values in `config/budgets.json`.

## Notes

- **Opening** (Phase 3 decision 1): a tree click shows the file in its default view in the active pane's active tab (never a terminal's), or focuses that pane's tab already showing it; a double-click or *Open in New Tab* adds a tab, and a double-click first undoes its first click's replace (`treeDoubleClickMs`). A tree row dropped on a pane opens there or splits at the edge. Tool views (History, Deleted Files, Broken References, Settings) open as tabs (decision 3).
- **Buffers** (decision 2): `tab-holds.ts` holds a tab's buffer (`buffer-store` `hold`) from the tab's first activation until it closes or follows a rename, for views that read text (`needsBuffer`); an entered board card holds its own (`CardEditor.tsx`: the Markdown editor for notes and `.txt` (Phase 8 decision 5), Monaco for code; `TextCardEditor` for a text card, lazy like the views). The buffer closes, after its save, when the last hold goes. A file deleted or moved away closes its tabs (`closePaths`), clean buffers at once and a conflicted one once Accept Disk closes it; a rename in the tree retargets them (`afterMove` with the old path).
- **Session** (decision 4): the layout is saved under `pane.layout` in workspace app state on every change (a Phase 2 `pane.lastPath` opens as one tab). At start only each pane's active tab loads; its buffer and view chunk load alongside the tree, without waiting for it, so Monaco builds its editor while main is still listing the workspace. Other tabs load when selected.
- Sends `app:workspaceShown` once the tree is loaded and every restored active text tab has painted (or at once when there is none), which releases main's open-time background pass.
- **Panes** (`PaneView.tsx`): the header has the title, the collapsed conflict indicator, the state label, the view switch (the modes `viewRuleFor` allows), History or Back to file, Split right, Split down and Zen. The conflict bar sits under the header, per pane. Zen hides the sidebar and shows only the active pane.
- **Sidebar width**: dragging the sidebar's right edge resizes it live (`--app-sidebar-width` on the shell, `clampSidebarWidth` in `sidebar-width.ts`: within `sidebarWidthRange`, the main area keeping `minPaneSizePx`) and saves the width to app settings on release (`sidebarWidth`, theme-engine's contract); a double-click resets it to the token.
- **Terminals** (Phase 7): the `>_` button at the top left of the sidebar and New Terminal (`newTerminal`, Ctrl+`) open a terminal tab with a fresh id. app-shell owns the terminal sessions (terminal-view's `sessions.ts`), marks the ones a restored session holds, and passes every layout's terminal ids to `retain`, so a closed tab's shell dies.
- **Commands**: app-shell registers open file, command palette, split right and down, close tab, next and previous tab, focus pane 1–4, toggle view, toggle Zen, switch theme, open settings, Deleted Files, Broken References, History, Search Workspace and Copy Context Bundle, and dispatches hotkeys in the capture phase on the window, and those main forwards from a Live Web page (`web:key`).
- Wires buffer-store's `beforeConflict` and `beforeDiscard` to `history:recordLocalUnsaved`, and feeds every `conflict` event to the conflict-bar fatigue model.
- Restore runs `ops:restore`, then refreshes the tree and the buffer and opens the file.
- Recent Operations at the bottom of the sidebar (shown once there is one): Undo per entry; `changedSince` lists the changed files (each opens its History) with Undo anyway.
- Rename and move from the tree first ask `refs:planMove`, then show *Update N links in M files* with HTML links listed and skipped files named (`MovePrompt.tsx`). Choices: Update links (default), Don't update, Cancel, plus *Always update links in this workspace*, saved in app state and also switchable in Settings. With nothing to rewrite, or the setting on, the move runs without asking. Rewritten buffers are refreshed afterwards.
- A move matched outside the app (`refs:movedOutside`) shows a toast with the rewrite's label and Undo.
- Broken References repairs run `ops:repairReference` and refresh the source's buffer.
- **Copy Context Bundle** (Phase 6 decisions 10, 11): from the palette (the active file; not a board, which bundles its selection), the tree's context menu (a file, a folder, or the workspace from empty space) and a board's Bundle button (`ViewServices.bundle`). app-shell sends the scope with the text of every buffer with unsaved edits to `bundle:build` and shows `BundlePrompt.tsx`: the files, their sizes and roles, anything left out, and the token estimate; Copy sends the text to `bundle:copy`.
- The sidebar switches between Files (the tree, kept mounted while hidden) and Search (search-view; Phase 6 decision 6), and ends with the Links section (links-panel) for the active tab's file.
- Boards get their file view (`WhiteboardFiles`) from the tree, `createNote` (Extract to Note File) creates the file and refreshes the tree, and `renderCardEditor` mounts Code/Raw in an entered code card (decision 8). The tree menu's New Board writes an empty board (`Untitled.canvas`, deduplicated) and opens it.
- Reattach History: on a workspace change, `access:listReattachCandidates`; if any, a prompt in the sidebar calls `access:reattach`, which reopens the folder under the old id.

## Tests

Covered by the `coldStart`, `openNote`, `externalChangeVisible` and `enterCardMonaco` probes through its `tree-ready` and `pane-ready` test ids; `tab-holds` through buffer-store's hold test and the pane model's tests; `sidebar-width.test.ts` for the clamp.
