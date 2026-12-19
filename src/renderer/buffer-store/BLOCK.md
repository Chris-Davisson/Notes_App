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
- `editor-history.ts` keeps the undo history of editors that unmounted with edits, one cache per buffer store. Each editor type stores its own snapshot under `historySlot(kind)` with an estimated byte size; all of them share `editorHistoryMaxBytes` (or `historyLimits.editorMiB`) and evict the least recently stored first. `take` returns a snapshot only if the text still matches and hands ownership back to the view; a snapshot dropped for any reason is disposed. Retiring the workspace empties the cache.
- Reads and writes carry the workspace session ID. After a successful workspace switch, `retire()` aborts the workspace lifetime signal and clears timers, holds and buffers and ignores late results.

## Tests

`buffer-store.test.ts` covers user edits, Auto-Save, Manual Save, refresh, conflict fatigue, resolution and failed writes or backups. Delayed IPC tests cover typing during reload and conflict resolution, opening or releasing during a save, retiring a workspace, and checking editor output and draft revisions before exit.
