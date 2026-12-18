# links-panel

> **Process:** renderer.

## Purpose

Lists incoming and outgoing links and board connections for the active Workspace file. The `showLinksPanel` setting controls its visibility.

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts) (`refs:incoming`, `refs:outgoing`, `refs:boardNeighbours`, `refs:changed`).

## Behavior

The count sums unique incoming files, distinct outgoing destinations and individual board edges. Empty groups are omitted. Rows expose full paths on hover and scroll separately from Recent Operations.

Follows the active tab's file in Workspace mode. *Linked from*: files referencing it (deduplicated). *Links to*: files it links to, with broken or ambiguous links shown as written in red. *On boards*: each `.canvas`/`.page` edge touching a card showing the file, with direction, label, neighbor card, and board name to open it. Re-queries on `refs:changed`; collapsible.

## Dependencies

reference-index (through IPC)

## Budget rows owned

none

## Tests

Queries are covered by `src/main/reference-index/reference-index.test.ts`.
