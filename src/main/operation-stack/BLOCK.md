# operation-stack

> **Process:** main.

## Purpose

Records workspace operations and checks file revisions during undo and redo. Recent Operations displays the stack.

## Contract

[`src/contracts/operation-stack.ts`](../../contracts/operation-stack.ts)

## Behavior

Restore and link rewrites pass the content hash from the latest read to the write path when available. For protected native documents, Restore asks the user to back up the original first.

- `ops:move`: `write-path` move (history renames the log through its hook). With `rewriteReferences`, `reference-index` decides which files to rewrite before the move runs, and each is rewritten after it through `fs:writeText` with `source: 'rewrite'`, against the `mtime` it was read at. Files in `skip` (unsaved edits in a buffer) and files that changed in between are left alone. Touched: the moved file or folder first, then each rewritten file. Its `mtime` is taken after the rewrites, since writing inside a moved folder changes the folder's own `mtime`.
- `ops:repairReference` (`referenceRepair`): points every link in one note or board written as `raw` at another file (Broken References).
- `externalMoves` (main only, `referenceRepair`): after `reference-index` matches moves made outside the app, rewrites what referenced them. The moves already happened, so undo reverts only the rewrites.
- `ops:restore`: reads the history blob, then `fs:writeText` with `source: 'restore'` against the current `mtime`, keeping the file's BOM. A deleted file is recreated (folders included). Touched: the file. The text on disk before the restore is kept in the operation for undo.
- `ops:addTask` verifies the target list against a board revision and writes one card with a relative source link. For MCP calls, a main-only callback rechecks the source revision, session grant and editor state inside the queue before writing. Undo restores the previous text or sends an unchanged new board to Trash. Redo recreates a new board exclusively. Later changes block either operation even with `force`.
- Moves, restores and repairs record modification times. Undo checks for later changes unless forced, restores prior content and reverses any move. A conflict during a write returns `changedSince`.
- Operations and undos run one at a time. The stack lives for the workspace session in memory; `ops:list` is newest first and `ops:changed` carries the whole list.
- Two budgets bound the stack, each dropping its oldest entries first: delete snapshots count their snapshot size against `trashUndoMaxBytes`, and every other operation counts its serialized size against `operationHistoryMaxBytes`. The profile's `historyLimits` override both, and `setLimits` trims at once when Settings lower them.
- The watcher suppresses these writes like any app write, so the renderer refreshes the tree and open buffers itself after an operation or undo.

## Dependencies

write-path, history, reference-index, access

## Budget rows owned

none

## Tests

`operation-stack.test.ts` (real temp folders, history and write-path wired): move and undo with history following, restore recorded as `restore` and undone to the previous text, undo refused after a later change and applied with `force`, move undo refused after an edit, deleted file recreated and trashed again on undo, missing version, list order. Moves with rewrites, repairs, and outside-move rewrites are tested in `src/main/reference-index/reference-index.test.ts`.
