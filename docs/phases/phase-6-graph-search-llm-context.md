# Phase 6 — Relationship Graph, Global Search & LLM Context Tools

> **Status: STAGED.** Scope card, not a work order. The human expands this doc into tasks before development begins. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

The payoff layer: full-workspace search, backlinks, and the one-click LLM context bundler — all in memory, no SQLite.

## Depends on

Phase 2 (reference index — relationships come only from it; this phase adds no second relationship index), Phase 1 (`workspace-scanner` and watcher), Phase 3 (panes hosting the UIs).

## Governs

- `../VISION.md` Clarification 4 ("No SQLite — Plain-File Relationships + In-Memory Graph")
- `../VISION.md` Clarification 5 ("Frictionless LLM Feeding", all three items)
- `../VISION.md` Clarification 7 (reference index contract this phase builds on)
- `../VISION.md` §1 goals 1 and 10; "Where the Effort Goes" (this phase is a stated differentiator)

## Scope

1. **`text-index`:** full-text index in the main process, a `workspace-scanner` consumer updated incrementally from watcher events.
2. **Workspace search:** first results within budget, link-aware via the reference index.
3. **Backlinks & relationship inspector:** per-file inbound links, outbound links, and canvas edges touching the file.
4. **`context-bundler`:** right-click any note, folder, or selection of whiteboard cards → copy/export a structured bundle (note text, linked neighbors, whiteboard relationship edges).
5. **`mcp-bridge` (optional):** opt-in local endpoint from the main process exposing the link and canvas graph. Last item; cutting it does not block the phase.

## Performance budget rows owned

`searchFirstResults`, `indexOnOpen`, plus `keystrokeToPaint` ("never blocked by indexing").

## Tests

- Index correctness against `bench/`: incremental updates from watcher events match a from-scratch rebuild.
- Search-latency probes wired into the bench runner.

## Done when

Owned budget rows pass on `bench/`, a bundle copied from a board selection contains the expected neighbors and edges, and incremental indexing survives a torture session of external agent edits without drift from a cold rebuild.
