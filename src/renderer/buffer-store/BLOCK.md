# buffer-store

> **Owning phase: Phase 1.** Process: renderer.

## Purpose

One FileBuffer per open path; dirty state; autosave; reload events.

## Contract

[`src/contracts/buffer-store.ts`](../../contracts/buffer-store.ts)

## Dependencies

write-path (IPC), watcher events, history (`history:recordLocalUnsaved`, 1b), config

## Budget rows owned

`keystrokeToPaint` (autosave never blocks), `externalChangeVisible` — values in `config/budgets.json`.

## Notes

`beforeConflict` runs on every conflict detection, before the event; `beforeDiscard` runs before Accept Disk replaces unsaved text. A failing snapshot is logged and never holds the conflict back. `refresh(path)` (on the handle, not the contract) re-checks the disk after an app operation the watcher suppresses (restore, undo) and treats it as an external change. `unsavedPaths()` lists buffers holding text not on disk, which an in-app move leaves out of its link rewrites and a Live Web page sends to main when it mounts.

`hold(path)` and `release(path)` (Phase 3 decision 2) count the tabs and cards showing a path: the first hold opens the buffer, the last release closes it after flushing its save. Every view of a path shares the one buffer, so an edit in one shows in the others through `changed` events.

`addFlusher(path, { pending, flush })` (Phase 4 decision 4): an editor that holds edits not yet passed to `edit` (the rich editor's serialize debounce) registers how to push them. `flushAll` and `close` run every flusher for the path before saving. An external change to a clean buffer whose flusher reports pending edits flushes them first, so it meets a dirty buffer and becomes a conflict instead of a reload that would drop typing.

## Tests

`buffer-store.test.ts`: dirty only on user edits, debounced autosave, clean reload emits old/new, conflict holds autosave and runs `beforeConflict` first, Accept Disk / Keep Mine, unseen disk change becomes a conflict, `flushAll`, one buffer per path, a snapshot before every conflict while fatigue collapses the bar, a failing snapshot still reports the conflict, Accept Disk records the discarded text, `refresh` reloads a clean buffer and conflicts a dirty one, a held buffer stays open until the last release and saves before it closes.
