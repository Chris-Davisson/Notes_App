# history-view

> **Process:** renderer.

## Purpose

Per-file version list with Monaco diff and Restore, plus the Deleted Files recovery view (`docs/VISION.md` Clarification 6).

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`HistoryViewProps`); `TabContent` `history` and `deletedFiles` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

Review draft selects the latest unsaved entry even if a later external change is first in the list. Version entries are keyboard-focusable buttons.

- `HistoryView`: lists versions newest first with source (`You`, `External`, `Restore`, `Initial`, `Unsaved`, `Deleted`), timestamp, and size. Diffs the selected version in a read-only Monaco diff editor against current disk text (empty if deleted). Restore calls `onRestore`, which `app-shell` runs via `ops:restore`; disabled when identical to disk. Reloads on `history:changed` for its path.
- `DeletedFilesView`: lists `history:listDeleted` with one-click Restore per file; reloads on `history:changed`.
- Both load lazily from `app-shell`. `HistoryView` shares the Monaco chunk with `code-view`; `DeletedFilesView` does not load Monaco.
- Opened from the pane header (`History`), tree context menu, or Command Palette.

## Dependencies

history, operation-stack (through app-shell), code-view (`monaco.ts`)

## Budget rows owned

none

## Tests

`history-view.test.ts`: source labels, size formatting, row identity.
