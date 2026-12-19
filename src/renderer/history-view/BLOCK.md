# history-view

> **Process:** renderer.

## Purpose

Displays external changes, compares recorded text with the current file, and restores previous versions and deleted files.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`HistoryViewProps`); `TabContent` `history` and `deletedFiles` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

A narrow History pane stacks the scrollable version list above the comparison. The External changes control shares the sidebar footer alignment and exposes an unread count.

- `ExternalChanges` groups nearby `watcher:externalChanges` events using `externalReviewGroupMs`. The current workspace session keeps the latest event per path up to `externalReviewLimit` (or the profile's `historyLimits.reviewPaths`; lowering it trims the list at once), with a notice when it drops older rows. Each path can be marked reviewed or unreviewed. Further edits reopen review. The dialog reads buffer status only for visible rows. Open shows an existing file, and History marks the item reviewed and opens its versions, including deleted files. Reviewing items never writes files or resolves conflicts.
- When the latest disk entry is external, History initially compares the preceding different disk version against the current file. Review draft instead selects the latest unsaved entry. Version entries are keyboard-focusable buttons. Restore waits for the selected blob and a successful disk read or a confirmed deletion.

- `HistoryView`: lists versions newest first with source (`You`, `External`, `Restore`, `Initial`, `Unsaved`, `Deleted`), timestamp, and size. Diffs the selected version in a read-only Monaco diff editor against current disk text (empty if deleted). Restore calls `onRestore`, which `app-shell` runs via `ops:restore`; disabled when identical to disk. Reloads on `history:changed` for its path.
- `DeletedFilesView`: lists `history:listDeleted` with one-click Restore per file; reloads on `history:changed`.
- Both load lazily from `app-shell`. `HistoryView` shares the Monaco chunk with `code-view`; `DeletedFilesView` does not load Monaco.
- Opened from the pane header (`History`), tree context menu, or Command Palette.

## Dependencies

history, watcher, buffer-store, operation-stack (through app-shell), code-view (`monaco.ts`)

## Budget rows owned

none

## Tests

`history-view.test.ts`: source labels, size formatting, row identity.

`external-changes.test.ts` covers grouping, deduplication, deletion and recreation, stale review actions, retention, and initial version selection. `scripts/desktop/changes.mjs` exercises the watcher, per-file review controls, and comparisons of edited and deleted notes in a disposable workspace.
