# Notes App — Plan Documents

The plan for **Notes App** (working name), a new local-first, AI-native **Note-Taking & Interactive Workspace**. It is a separate app from StrataCanvas (`graph_app`) and ports selected StrataCanvas code by copying it (`VISION.md` §2).

## Files

| File | Role |
| :--- | :--- |
| `VISION.md` | **The god doc.** Goals, non-goals, Building Blocks, Performance Budget, bench and initial config values, what to port from StrataCanvas, Clarifications 1–8, and the repository/process layout (§5) that `ARCHITECTURE.md` is created from. |
| `phases/spike-md-round-trip.md`, `phases/phase-0-*.md` … `phases/phase-8-*.md` | One doc per phase. Together they are **the Technical Specification**. A **Staged** doc is a scope card; it is expanded into a task list and marked **Ready** before its phase starts. |

## Rules for anyone (human or agent) working from these docs

1. **Read order.** An agent implementing a phase reads that phase's doc, the `VISION.md` sections it cites, `ARCHITECTURE.md`, the contracts in `src/contracts/`, and the `BLOCK.md` of each block it touches — nothing else is required context.
2. **Document precedence.** When documents disagree, the winner is, in order: landed contracts in `src/contracts/`, `config/`, and `ARCHITECTURE.md` — these describe what exists — then the phase docs, then `VISION.md`, then any `BLOCK.md`. Changes flow downward: a decision that changes a contract updates the contract, the phase doc, `VISION.md`, and any affected `BLOCK.md` in the same change.
3. **Stop, don't guess.** An agent that finds a contradiction between documents stops and reports it instead of picking a winner itself.
4. **Cite, never copy.** Phase docs and `BLOCK.md` files reference `VISION.md` sections, config keys, and budget row names by name — they never restate values. Numbers live in `VISION.md` (initial values) and `config/` (current values), nowhere else.
5. **Contracts land with their phase.** A block's contract is written as the first task of the phase that implements it, never earlier.
6. **Budgets are gates.** A phase is not done until its Performance Budget rows (listed in its doc) pass under `npm run bench` on the reference machine.
7. **Docs are checked.** `npm run docs:check` (part of `npm test` and CI) fails on drift it can find mechanically: config keys missing from `VISION.md`'s Initial Config Values table or listed there but gone, budget rows out of step across `config/budgets.json`, `VISION.md` and the probes, blocks out of step across their `BLOCK.md` folders, `VISION.md`'s block table, Draft markers and `ARCHITECTURE.md`'s Implemented list, backticked repo paths that do not exist, decision references a phase does not have, decisions out of sequence, and a phase whose status line disagrees with the Status table below. Prose that is merely out of date is still found by reading.

## Status

| Phase | Doc | State |
| :--- | :--- | :--- |
| S — Markdown Round-Trip Spike | `phases/spike-md-round-trip.md` | **Done** — both gates pass; findings in `fixtures/md-corpus/REPORT.md` |
| 0 — Repo, Contracts & Config Scaffolding | `phases/phase-0-contracts-config-scaffolding.md` | **Done** |
| 1 — Core Workspace, Live File Tree & Buffer Layer | `phases/phase-1-workspace-tree-buffers.md` | **Done** 2026-12-04 — all four owned bench rows pass; StrataCanvas comparison and the manual `npm run dev` check done (first run on macOS) |
| 2 — `.canvas` Whiteboard Files & Reference Index | `phases/phase-2-canvas-files-reference-index.md` | **Done** — both owned rows pass on the reference machine within the relaxed budgets |
| 3 — Multi-Pane Viewport Shell & Theming | `phases/phase-3-viewport-shell-theming.md` | **Done** |
| 4 — Zim-Style Rich Note Editor | `phases/phase-4-rich-note-editor.md` | **Done** — owned rows pass on the reference machine |
| 5 — Live HTML/CSS/JS Sandbox, PDF View & Live Board Cards | `phases/phase-5-web-sandbox-snapshots.md` | **Done** 2026-12-04 — 5a, 5c (PDFs in Chromium's viewer) and 5d (live board cards, coloured code cards, YouTube) built; 5b (snapshots) dropped. `boardMemory` and `panZoom` pass on the reference machine with the bench board's live cards running |
| 6 — Relationship Graph, Search & LLM Context | `phases/phase-6-graph-search-llm-context.md` | **In progress** — built 2026-12-04 (text index in a worker thread, Search tab, Links panel, context bundler; MCP bridge deferred); its rows are not yet run on the reference machine |
| 7 — Terminal Tabs | `phases/phase-7-terminal.md` | **In progress** — built before Phase 6 (xterm.js and node-pty); the reference-machine check is open |
| 8 — Markdown View | `phases/phase-8-markdown-view.md` | **In progress** — built before Phase 6 (CodeMirror live preview, the default for `.md` and `.txt`); its rows pass on the reference machine; Chris's verdict from his own notes is open |

## Settled decisions

Recorded in `VISION.md`; listed here so nobody reopens them by accident.

- Notes App is a separate app. No StrataCanvas migration or import (`VISION.md` §1 Non-Goals).
- One app window; buffers in the renderer, disk in main (`VISION.md` §1 Non-Goals, §5).
- Notes open in the Markdown view, over the file's own text; Rich stays switchable for `.md` (Clarification 1, Phase 8 decisions 1, 6).
- `.html` opens in Live Web or Code/Raw, never as a note (Clarifications 1, 3).
- Root-level `.html` pages are scoped to their own file (Clarification 2).
- Board HTML, PDF, video and YouTube cards render live down to `liveCardZoom`; no snapshots (Clarification 2, Phase 5 decision 26).
- PDFs open in Chromium's built-in viewer, not pdf.js (Phase 5 decision 17).
- Pages are local only in v1: no network, no network grants, external links do nothing (Clarification 2, Phase 5 decisions 7 and 8). The renderer's one network exception is a board's YouTube embed from `youtube-nocookie.com` (Phase 5 decision 35).
- Mdast offsets are UTF-16 string indexes, never byte offsets (Clarification 1).
- Saves patch whatever verifies by re-parse, down to list items and table rows; whole-file is the reported last resort. The semantic gate ignores nesting order of co-extensive marks (Clarification 1).
- One `workspace-scanner` pass feeds history, the reference index, and the full-text index (Clarification 4).
- Every mutation goes through `write-path`; canonical paths are workspace-relative POSIX (Clarification 4).
