# Phase 6 — Relationship Graph, Global Search & LLM Context Tools

> **Status: READY.** Decisions settled 2026-12-04; built 2026-12-04, after Phases 7 and 8. See `../README.md` for rules and read order.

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

## Decisions

Settled 2026-12-04.

1. **Search runs in its own thread.** The full-text index lives in a `worker_threads` worker in main (`dist-electron/text-index-worker.cjs`, unpacked from the asar). Main hands it text the scanner and the app's writes already have, and file changes from the watcher, which the worker re-reads itself. Main's event loop never tokenizes, so indexing cannot hold up saving, watching or typing.
2. **A small hand-written index, not a search library.** Measured on `bench/` (10,061 files, 225 M characters) on the VM: MiniSearch took 27 s to index; an inverted index of about 300 lines (term to sorted postings, BM25 ranking, prefix expansion over a sorted term list) took 6 s and does only what decision 5 needs. FlexSearch is faster than MiniSearch but harder to update one document at a time. Both libraries carry features this app does not use (fuzzy matching, field boosting APIs, serialization). The engine is `src/main/text-index/engine.ts`.
3. **What gets indexed.** Every text file under `textSizeLimitBytes` that the ignore globs let through, from the same startup pass the reference index uses: `.md`, `.txt`, code, the visible text of `.html`, and a `.canvas` board's text cards, file paths, link URLs and labels. Path words weigh three times body words. No second scan of the folder.
4. **Disk is the source.** The index follows the watcher and the app's own writes. Unsaved typing is searchable once autosave lands, as with the reference index.
5. **Queries.** Every word must match; the last word, while still being typed, also matches as a prefix (at most 64 expansions); `"quoted phrases"` must appear as written; `in:folder/` limits to a folder. Case and accents are ignored. Results rank by BM25 (k1 1.2, b 0.75).
6. **Search in the sidebar** (revised 2026-12-04; first built as a tab, which the opened file covered). The sidebar switches between Files and Search; Mod+Shift+F (`searchWorkspace`) shows Search and focuses its input, Escape goes back to Files. Results are grouped by file with up to three matching lines each, matches highlighted; a newer query's results replace an older one's. A click opens the file the way a tree click does, at the line in the Markdown and Code views, and the results stay; Enter opens the first.
7. **Links without a second index.** A Links section at the bottom of the sidebar follows the active file: files that link to it, files it links to (broken ones in red), and cards joined to it by an edge on a board, with the board's name. It reads the reference index, which gains `refs:outgoing` and `refs:boardNeighbours`, and re-queries on `refs:changed`. No graph view: boards are the spatial view.
8. **What a bundle holds.** A file: the file, plus every file it links to and every file that links to it, one step out. A board selection: the selected cards' files and text cards, the edges with an end in the selection, and the files at their other ends, plus links one step out from the selected files. A folder: every text file under it, no neighbours.
9. **Format.** One Markdown document: a header (workspace, time, what was bundled, counts, anything left out or unsaved), a Relationships list (`A → B (via)`), text cards in `<card title="…">` blocks, then each file in a `<file path="…" role="start|neighbour">` block.
10. **Size cap.** `bundleMaxBytes` (400,000 bytes, about 100k tokens). The starting files stay whole; past the cap, linked files share what is left as excerpts marked `cut="true"`, each at least 1,000 bytes, and those that do not fit are named in the header as left out. Unsaved buffer text is used in place of the file and marked `unsaved="true"`. A prompt shows the files, sizes and a token estimate (characters ÷ 4) before anything is copied.
11. **Copy only.** Copy Context Bundle is in the palette (the active file), the tree's context menu (a file, a folder, or the whole workspace from empty space) and a board's toolbar (Bundle, for the selection). Main writes the clipboard. Saving a bundle as a file can come later.
12. **MCP bridge deferred.** A local endpoint other programs can call is a new attack surface. It gets its own phase and threat model; `mcp-bridge` stays Draft.
13. **Probes.** `searchFirstResults`: the last keystroke of a query to its result rows painted, median of ten queries with the index built. `indexOnOpen`: process creation to the `text-index:ready` mark, failing if an IPC round trip or two frames take over 250 ms while it builds. `keystrokeToPaint` already types right after the workspace opens, so on a cold start it types while the index builds; it reports which.
14. **No drift.** A test makes 300 random edits, creates, moves and deletes on disk, feeds the incremental index the watcher's changes, and compares it term for term with a cold rebuild. They must match.

## Tasks

1. **`text-index` (main):** contracts, the engine, extraction, snippets, the worker and its channel, wiring to the scanner, watcher and writes (decisions 1–5, 14).
2. **reference-index additions:** `refs:outgoing`, `refs:boardNeighbours` (decision 7).
3. **`context-bundler` (main):** the bundle, `bundle:build`, `bundle:copy`, `bundleMaxBytes` (decisions 8–11).
4. **`search-view` (renderer):** Search in the sidebar, open-at-line in the Markdown and Code views (decision 6).
5. **`links-panel` (renderer):** the sidebar section (decision 7).
6. **Bundle UI:** the prompt in app-shell, the palette command, the tree item, the board's Bundle button (decisions 10–11).
7. **Probes:** `searchFirstResults`, `indexOnOpen`, the `keystrokeToPaint` report (decision 13).
8. **Docs.** `../VISION.md`, `ARCHITECTURE.md`, the blocks' `BLOCK.md`, the contracts.

## Performance budget rows owned

`searchFirstResults`, `indexOnOpen`, plus `keystrokeToPaint` ("never blocked by indexing").

## Tests

- text-index: query parsing, folding and prefixes; ranking, phrases and `in:`; searchable text of boards and HTML; snippets and their ranges; the worker core following changes on disk; the drift test (decision 14).
- context-bundler: a file with its neighbours; a board selection with its edges, cards and neighbours; a folder; the cap cutting and leaving out neighbours; unsaved text.
- Search-latency probes wired into the bench runner.

## Done when

Owned budget rows pass on `bench/`, a bundle copied from a board selection contains the expected neighbors and edges, and incremental indexing survives a torture session of external agent edits without drift from a cold rebuild.

## Progress

| Task | State |
| :--- | :--- |
| 1 text-index | Done; the drift test passes and catches a broken `remove` |
| 2 reference-index | Done |
| 3 context-bundler | Done |
| 4 search-view | Done |
| 5 links-panel | Done |
| 6 Bundle UI | Done |
| 7 Probes | Built. On the VM (2 cores, software raster): `searchFirstResults` 61 ms and `indexOnOpen` 9.8 s pass; `keystrokeToPaint` while the index builds is p95 70–85 ms against 31–40 ms with the index switched off, the worker taking one of the VM's two cores from the renderer. Not yet run on the reference machine |
| 8 Docs | Done |
