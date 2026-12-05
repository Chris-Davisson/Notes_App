# links-panel

> **Owning phase: Phase 6.** Process: renderer.

## Purpose

The Links section at the bottom of the sidebar (`docs/phases/phase-6-graph-search-llm-context.md` decision 7).

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts) (`refs:incoming`, `refs:outgoing`, `refs:boardNeighbours`, `refs:changed`).

## Behavior

Follows the active tab's file. *Linked from*: files with a reference to it, once each. *Links to*: the files it links to, broken or ambiguous ones shown as written in red. *On boards*: each edge at a card showing the file, its direction, label and the card at the other end, with the board's name to open it. Re-queries on `refs:changed`; collapsible.

## Dependencies

reference-index (through IPC)

## Budget rows owned

none

## Tests

None of its own; the queries are covered by `src/main/reference-index/reference-index.test.ts`.
