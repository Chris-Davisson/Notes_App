# buffer-store

> **Process:** renderer.

## Purpose

Shares one `FileBuffer` per open path within a workspace session. It tracks unsaved edits, schedules saves and handles reloads, conflicts and draft backups.

## Contract

[`src/contracts/buffer-store.ts`](../../contracts/buffer-store.ts)

## Dependencies

write-path (IPC), watcher events, history (`history:recordLocalUnsaved`), config

## Budget rows owned

`keystrokeToPaint`, `externalChangeVisible` — values in `config/budgets.json`.

## Behavior

Each new edit restarts the `autosaveDebounceMs` timer. The delay measures a pause in typing. Drafts held only in the renderer can be lost on a crash. A normal workspace exit checks the latest revision against the file or its History backup.

- File operations run in order per path while typing and opening another view remain immediate. Reload, Revert and Accept Disk check the edit revision before replacing text. Keep Mine uses the normal save path and acknowledges only the submitted text.
- `beforeConflict` runs before each conflict event. A failing snapshot still surfaces the conflict. `beforeDiscard` backs up unsaved text before Accept Disk or Revert replaces it. A failed backup leaves the draft in place. A failed save reports `FileBuffer.saveError` via `changed`. A successful write clears it.
- `hold(path)` and `release(path)` count tabs and board cards showing a path. The last release checks again after flushing in case the file reopened. Failed writes and conflicts stay available in memory. Manual Save backs up drafts to History before closing.
- `setAutoSave(enabled)` toggles debounced autosave (`autosaveDebounceMs`). `flushAll()` explicitly saves in either mode. `stashUnsaved()` backs up without writing. `prepareToLeave()` saves in Auto-Save mode and checks that every unresolved draft, including typing after a conflict, has a current History backup. It returns false if the editor cannot flush or the latest draft lacks a durable copy.
- `addFlusher` registers editors with debounced serialization. An editor can report `hasUnstoredEdits()` separately from `pending()` if a proposed conversion stays visible after the editor backs it up. `unsavedPaths()` and case-folded `hasUnsaved(path)` include pending editors. `refresh(path)` checks disk after suppressed app operations (restore, undo).
- `editor-history.ts` tracks active undo and redo stacks and inactive snapshots against one estimated workspace limit (`editorHistoryMaxBytes` or `historyLimits.editorMiB`). Each active stack reports changes through `track`. A microtask checks for excess after an edit. Settings changes check immediately. Inactive snapshots go first in storage order, followed by mounted stacks in order of last update. Snapshot size includes text and editor payload. The budget excludes the working document and editor UI.
- `historySlot` transfers snapshots by kind, path and matching text. Eviction disposes retained models. Watcher and app operations invalidate affected paths. Moved and deleted views cannot repopulate the cache on unmount. Tab positions are released with closed tabs. Workspace retirement clears all entries and stops pending trims.
- Reads and writes carry the workspace session ID. After a successful workspace switch, `retire()` aborts the workspace lifetime signal and clears timers, holds and buffers and ignores late results.

## Tests

`buffer-store.test.ts` covers user edits, Auto-Save, Manual Save, refresh, conflict fatigue, resolution and failed writes or backups. Delayed IPC tests cover typing during reload and conflict resolution, opening or releasing during a save, retiring a workspace, and checking editor output and draft revisions before exit.
