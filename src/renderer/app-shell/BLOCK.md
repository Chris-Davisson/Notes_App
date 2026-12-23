# app-shell

> **Process:** renderer.

## Purpose

Connects the Notebook binder and Workspace tree to the pane layout, open buffers, commands, dialogs and recovery notices.

## Contract

Top-level UI shell; composes all renderer contracts and [`src/contracts/app.ts`](../../contracts/app.ts).

## Dependencies

file-tree, buffer-store, pane-layout, view-renderers, note-view, code-view, markdown-view, rich-editor, whiteboard-view, command-palette, theme-engine, conflict-bar, history-view, broken-references, search-view, links-panel, terminal-view, config

## Budget rows owned

`coldStart`, `openNote` — values in `config/budgets.json`.

## Behavior

- The sidebar offers Pull, Push and Sync both ways on paired workspaces and Sync now on cloud workspaces. `Nearby.tsx` opens a dialog to discover devices and send one saved file or selected or typed text. Welcome also offers Nearby and cloning into a new workspace under *Other ways to start*. The footer Nearby row follows `showNearby` but shows while Nearby is on.

- The shell reports the active file path to `agent-support` and answers session-scoped checks with a clean-editor flag. Agent saves refresh the affected buffer, show a notice and refresh the tree for new files. Settings receives the current session ID.

- **Append to Markdown Note** (`appendNote` in the command palette) filters the workspace file list by path. `note-actions.ts` checks for unsaved edits before and after reading, rejects Kanban frontmatter, and sends a session-bound, hash-checked write with source `rewrite` to preserve a separate History version. It refreshes the open buffer after commit. Covered by `note-actions.test.ts` and the desktop regression.

- **Opening:** a tree click replaces the active pane's active tab (never a terminal tab or dirty file in Manual Save) or focuses an existing tab showing that file; a double-click or *Open in New Tab* opens a dedicated tab, undoing the first click's replace within `treeDoubleClickMs` (an active blank New tab is filled rather than kept). A blank tab shows `StartPane`; keyboard focus inside it makes its pane active before its buttons run, as a click does. Dropping a tree row onto a pane opens there or splits at the edge. Tool views (History, Deleted Files, Broken References, Settings, Search) open as tabs.
- **Buffers:** `tab-holds.ts` holds a tab's buffer (`buffer-store` `hold`) from first activation until close or rename for views that read text (`needsBuffer`). An entered board card holds its own buffer (`CardEditor.tsx`: Markdown editor for notes and `.txt`, Monaco for code; `TextCardEditor` for inline text cards). Buffers close after flushing saves when the last hold releases. Deleted files close clean tabs immediately (conflicted buffers wait for Accept Disk); renames retarget tabs (`afterMove`).
- `recovery.tsx` coordinates switch, close, reload and quit. A failed flush keeps the workspace open. Recovery paths are scoped to the original workspace. Review draft selects the latest unsaved version in History. A failed write offers Retry and Save a copy. `LiveUpdatesNotice.tsx` says when the file watcher gave up restarting (`watcher:state` is `failed`) and offers Retry; brief restarts stay quiet.
- `ViewBoundary.tsx` isolates a failed tab or view. A failure counts as a completed first paint, so the other tabs and background work stay live. Changing views clears the fallback. Reload uses `app:reloadRenderer` with the same draft checks. An outer boundary sits below `useWorkspaceExit`.
- Existing Word and RTF documents start in preview with Edit a copy and Back up & edit original actions.
- **Session:** layout persists under `pane.layout` in workspace app state (falling back to legacy `pane.lastPath` if absent). At startup only each pane's active tab loads alongside the tree so editors initialize while main lists the workspace; inactive tabs load on activation.
- Sends `app:workspaceShown` once the tree loads and restored active text tabs paint, releasing main's open-time background pass.
- The active editable file tab handles Undo and Redo while its tab label has focus. Selecting an editable file in the tree routes Undo and Redo to its active tab while the tree retains focus. A file command clears the preview target before the operation starts.
- **Panes** (`PaneView.tsx`): header displays title (extensionless in Notebook mode), collapsed conflict indicator, `Manual` save pill + `Save`/`Revert` controls when `autoSave` is off, buffer state label, per-tab Undo/Redo buttons (`undo-redo.ts`), view switcher (`allowedViewsFor` with labels from `viewLabelFor`, filtered through `visibleFileViews` for the header and More pane actions), History / Back to file, a **Done** button in Notebook mode to close non-file tool views, Split right/down (Workspace mode), and Zen mode. Opening an Obsidian `.md` file with `kanban-plugin:` YAML frontmatter auto-switches to `kanban` view once per tab+path.
- `WorkspaceActions.tsx` shows the mode switch (only when Settings offers both modes), New, Search and a Workspace terminal button (unless turned off). Recent Operations, Links, External changes, the Context and Make task buttons follow Settings → Features. The New menu, folder menus and palette share creation actions from the feature registry. New → More… temporarily reveals hidden choices. The configurable `capture` command creates a Markdown note or a Notebook Page. An empty pane shows recently modified notes and boards. The sidebar keeps its resize handle, folder picker and Settings.
- **Terminals:** `>_`, `Ctrl+\`` (`newTerminal`), and the palette open a Terminal tab with a fresh id. `app-shell` owns `TerminalSessions` (`terminal-view/sessions.ts`), marks restored terminals so they wait for Start, and calls `retain` on every layout change so closing a tab kills its shell.
- **Commands & Native Formatting:** registers workspace, pane, save, undo/redo, view-toggle (`allowedViewsFor`), Zen, theme, settings, search, History, Deleted Files, Broken References, New Page/Board/Kanban, Notebook mode toggle, Copy Context Bundle, and, when app source is available in an unpackaged build, self-host commands (`openSelfSource`, `generateArchitectureCanvas`, `selfRebuildAndReload`), syncing `settings.keymap` overrides into `command-palette`. Window keydown runs in capture phase; `web:key` forwards hotkeys from iframes; `app:formatAction` routes native right-click formatting via `dispatchActiveFormat`.
- **Manual Save & Close Protection:** syncs `settings.autoSave` into `buffer-store`; closing a tab with dirty unsaved changes in Manual Save prompts before discarding (`unsavedPrompt`) and snapshots discarded drafts via `history:recordLocalUnsaved`.
- The shell applies the workspace editor budget, drops closed tabs’ caret and scroll positions and invalidates cached history for moves and Trash operations.
- **Conflict & History wiring:** `beforeConflict` and `beforeDiscard` record `local-unsaved` in History; conflict events feed `conflict-bar`'s fatigue model. Restore runs `ops:restore`, refreshes tree and buffer, and opens the file. Recent Operations lists undoable workspace operations; moves prompt `MovePrompt.tsx` (unless `refs.autoUpdateLinks` is enabled) and refresh rewritten buffers; outside moves (`refs:movedOutside`) show an Undo toast; Broken Reference repairs run `ops:repairReference`.
- **Inline file rename (`renameFile`)** validates filenames with `isSafeFileName`, flushes dirty buffers, and renames through `operation-stack` so tabs and references follow. When the user types the first line during a Page rename, tab navigation and workspace exit wait for the handoff before checking the new buffer.
- **Copy Context Bundle** previews sources and unsaved text. The preview uses LF line endings for both clipboard text and byte counts. Rebuilding after edits or redactions requires confirmation.
- **Make task** captures a Page or Markdown selection by tab. `TaskPrompt.tsx` shows linked cards and open lists. The confirmation offers task navigation, a preview of just the task and excerpt, and undo.
- The workspace name opens the folder picker. The sidebar reserves room for files above a shared footer. Recent Operations and Links have separate scroll areas. External changes keeps its review state in Zen.
- The Binder stacks Sections above Pages when the columns would be cramped. Pane controls move to More as width decreases. Zen hides tabs, navigation and the writing footer. Its formatting toggle can reveal the toolbar.
- **Boards, Pages & Kanban creation:** wires `WhiteboardFiles`, `createNote`, and `renderCardEditor`. **New Page** creates `Untitled.page` and focuses its inline title (`requestTitleFocus`); **New Kanban Board** creates `Untitled.kanban` (`EMPTY_KANBAN`) and focuses its title; **New Board** creates `Untitled.canvas` and triggers sidebar inline rename (`renameRequest`).
- **Notebook / Binder mode** (`BinderSidebar.tsx`, `binder-model.ts`): maps top-level folders to Sections and files to an extensionless Page list (with optional `Files (N)` asset filter for dragging embeds onto pages), full right-click menus, and one focused pane while preserving the underlying split layout.
- **Reattach History:** prompts via `ReattachPrompt` when a moved workspace matches an orphaned history record (`access:listReattachCandidates` / `access:reattach`).

## Tests

`scripts/desktop/crash-recovery.mjs` checks automatic reload, the unsaved-work notice, repeated crashes and diagnostics. The packaged Mac test checks Calm in Notebook on a new profile.

`scripts/desktop/layout.mjs` checks alignment, resizing, menu focus, Zen, the Binder, and simultaneous operation and link lists.

`scripts/desktop/editor-recovery.mjs` blocks the Code module in a disposable profile, checks Page text in the live buffer and History, and simulates late and missing save replies.

`sidebar-width.test.ts` (width clamping), `binder-model.test.ts` (sections, pages, assets, sorting). Shell flows are also exercised by `scripts/bench/probes/`.
