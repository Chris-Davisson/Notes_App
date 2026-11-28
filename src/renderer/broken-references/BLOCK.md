# broken-references

> **Owning phase: Phase 2.** Process: renderer.

## Purpose

Broken References panel: every broken link and board file node, with suggestions and one-click repair.

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts) (`refs:broken`, `refs:changed`); TabContent `brokenReferences` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

Lists `refs:broken`, re-querying on `refs:changed`. Each row names the source (click to open it), the target as written, and whether it is missing or matches more than one file. Each suggestion is a button that calls `onRepair`, which app-shell runs as `ops:repairReference`. That points every link in the file written the same way at the chosen file, as one undoable operation. Opened from the tree context menu. Canvas cards' own *Locate* action arrives with the whiteboard in 2b.

## Dependencies

reference-index, operation-stack (through app-shell)

## Budget rows owned

none

## Tests

Thin over IPC. The listing and repair are covered in `src/main/reference-index/reference-index.test.ts`; the panel is checked by hand in `npm run dev`.
