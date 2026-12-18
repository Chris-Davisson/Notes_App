# broken-references

> **Process:** renderer.

## Purpose

Lists broken and ambiguous note links and missing board file targets. It shows candidate files and submits repairs through the operation stack.

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts) (`refs:broken`, `refs:changed`); `TabContent` `brokenReferences` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

Lists `refs:broken`, re-querying on `refs:changed`. Each row names the source (click to open it), the target as written, and whether it is missing or matches more than one file. Each suggestion calls `onRepair`, which `app-shell` runs as `ops:repairReference`, updating every matching link in that file as one undoable operation. Opened from the tree context menu or Command Palette. Missing targets on `.canvas` and `.page` file cards also offer an inline *Locate* action in `whiteboard-view`.

## Dependencies

reference-index, operation-stack (through app-shell)

## Budget rows owned

none

## Tests

Thin over IPC. Listing and repair are covered in `src/main/reference-index/reference-index.test.ts`.
