# operation-stack

> **Owning phase: Phase 1b.** Process: main.

## Purpose

Workspace-level undoable operations with mtime-checked undo.

## Contract

[`src/contracts/operation-stack.ts`](../../contracts/operation-stack.ts)

## Behavior

- `ops:move`: write-path move (history renames the log through its hook). With `rewriteReferences`, the reference index decides which files to rewrite before the move runs, and each is rewritten after it through `fs:writeText` with `source: 'rewrite'`, against the mtime it was read at. Files in `skip` (unsaved edits in a buffer) and files that changed in between are left alone. Touched: the moved file or folder first, then each rewritten file. Its mtime is taken after the rewrites, since writing inside a moved folder changes the folder's own mtime.
- `ops:repairReference` (`referenceRepair`): points every link in one note or board written as `raw` at another file (Broken References).
- `externalMoves` (main only, `referenceRepair`): after the reference index matched moves made outside the app, rewrites what referenced them. The moves already happened, so undo reverts only the rewrites.
- `ops:restore`: reads the blob, then `fs:writeText` with `source: 'restore'` against the current mtime, keeping the file's BOM. A deleted file is recreated (folders included). Touched: the file. The text on disk before the restore is kept in the operation for undo.
- Each operation records every touched file's mtime right after it ran. `ops:undo` compares them with the disk and returns `changedSince`, listing every changed file, unless `force`. Undo writes each rewritten file's previous text back, then moves back; undo of a restore writes the previous text back as a `restore`, or sends a recreated file to the Trash. A write conflict during undo also returns `changedSince`.
- Operations and undos run one at a time. The stack lives for the workspace session, in memory; `ops:list` is newest first and `ops:changed` carries the whole list.
- The watcher suppresses these writes like any app write, so the renderer refreshes the tree and open buffers itself after an operation or undo.

## Dependencies

write-path, history, reference-index (`readBlob`), access

## Budget rows owned

none

## Tests

`operation-stack.test.ts` (real temp folders, history and write-path wired): move and undo with history following, restore recorded as `restore` and undone to the previous text, undo refused after a later change and applied with `force` (the later version is in history), move undo refused after an edit, deleted file recreated and trashed again on undo, missing version, list order. Moves with rewrites, repairs and outside-move rewrites are tested in `src/main/reference-index/reference-index.test.ts`.
