# history-view

> **Owning phase: Phase 1b.** Process: renderer.

## Purpose

Version list, Monaco diff, Restore, Deleted Files.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (HistoryViewProps); TabContent `history` and `deletedFiles` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts)

## Behavior

- `HistoryView`: versions newest first with source (You, External, Restore, Initial, Unsaved, Deleted), time and size. The selected version (the newest by default) is diffed in a read-only Monaco diff editor against the file on disk now (empty if the file is gone). Restore calls `onRestore`, which app-shell runs as `ops:restore`; it is disabled when the version equals the disk. Reloads on `history:changed` for its path.
- `DeletedFilesView`: `history:listDeleted` with Restore per file; reloads on any `history:changed`.
- Both load lazily from app-shell. `HistoryView` shares the Monaco chunk with code-view; `DeletedFilesView` does not load Monaco.
- Opened from the pane header (History) and the tree context menu (History on a file, Deleted Files anywhere).

## Dependencies

history, operation-stack (through app-shell), code-view (`monaco.ts`)

## Budget rows owned

none

## Tests

`history-view.test.ts`: source labels, size format, row identity. The views themselves are thin over IPC and are checked by hand in `npm run dev`.
