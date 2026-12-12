# buffer-store

> **Process:** renderer.

## Purpose

One `FileBuffer` per open path; dirty state; debounced Auto-Save or Manual Save/Revert; reload and conflict events (`docs/VISION.md` Clarifications 3, 4).

## Contract

[`src/contracts/buffer-store.ts`](../../contracts/buffer-store.ts)

## Dependencies

write-path (IPC), watcher events, history (`history:recordLocalUnsaved`), config

## Budget rows owned

`keystrokeToPaint` (autosave never blocks), `externalChangeVisible` — values in `config/budgets.json`.

## Notes

- `beforeConflict` runs on every conflict detection before the event; `beforeDiscard` runs before Accept Disk or Revert replaces unsaved text. A failing snapshot is logged and never blocks conflict reporting. `refresh(path)` re-checks disk after suppressed app operations (restore, undo) and treats changes as external. `unsavedPaths()` lists dirty buffers so move rewrites skip them and Live Web pages receive overlays on mount.
- `hold(path)` and `release(path)` ref-count tabs and board cards showing a path: the first hold opens the buffer, and the last release flushes and closes it. Every view of a path shares the single buffer via `changed` events.
- `setAutoSave(enabled)` / `isAutoSave()` toggles between debounced autosave (`autosaveDebounceMs`) and Manual Save mode (`save`, `saveAll`, `revert`, `stashUnsaved`).
- `addFlusher(path, { pending, flush })`: editors with debounced serialization (`rich-editor`) register flushers so `flushAll`, `save`, `close`, and incoming external changes flush pending edits first rather than dropping typing.

## Tests

`buffer-store.test.ts`: dirty only on user edits, debounced autosave, clean reload emits old/new, conflict holds autosave and runs `beforeConflict` first, Accept Disk / Keep Mine, unseen disk change becomes a conflict, `flushAll`, one buffer per path, snapshot before every conflict even while fatigue-collapsed, failing snapshot still reports conflict, Accept Disk records discarded text, `refresh` reloads clean and conflicts dirty buffers, ref-counted holds save before closing.
