# Phase 2 — `.canvas` Whiteboard Files & Reference Index

> **Status: DONE 2026-11-25.** Owned rows pass on the reference machine within the relaxed budgets (Phase 4 decision 14). Decisions settled 2026-11-25. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

Whiteboards as standalone JSON Canvas files in the tree, using the canvas ported from StrataCanvas, and the reference index built before boards and notes start referencing files by path.

This phase lands before the pane shell (Phase 3) because Phase 3 opens everything as `(filePath, viewMode)`, whiteboards included.

## Depends on

Phase 1 (write path, history, watcher, scanner, operation stack). Spike S (`md-bridge` link extraction).

## Governs

- `../VISION.md` Clarification 5 (one `.canvas` per board, JSON Canvas 1.0 + `x-*` metadata, extract-to-note)
- `../VISION.md` Clarification 7 (all of it: link format, reference index, in-app and external move handling, Broken References panel)
- `../VISION.md` Clarification 8 (per-canvas undo with command objects, external-change reset)
- `../VISION.md` §2 (canvas and `canvas-file://` ports)

## Decisions

Settled 2026-11-25.

1. **Milestone order.** 2a is the reference index and move integrity, 2b the whiteboard. 2a needs no StrataCanvas code, and the goal wants the index in place before boards reference files.
2. **Rewrites into a file with unsaved edits.** An in-app move would rewrite a note whose buffer is dirty. The move goes ahead, that file's rewrite is skipped, and its links show as broken with the fix one click away in Broken References. Writing under a dirty buffer would otherwise force a conflict bar on an unrelated edit.
3. **The "make it automatic" setting** for in-app rewrites (Clarification 7): a per-workspace app-state key, shown as a checkbox in the confirm prompt, until Phase 3 brings a settings surface.
4. **Extract to Note File and undo.** The note is created beside the `.canvas` file, named from the card's first line (deduplicated like Duplicate), and the card swap is one per-canvas command. Undo brings the text card back and leaves the note in the tree. Making it one workspace operation would put a canvas edit, which lives in a renderer buffer, on the main-process stack.
5. **`.canvas` save formatting.** JSON has no block ranges, so a save re-serializes the whole file. It keeps the file's indentation style, key order, trailing newline, and every unknown field; an agent-written board is normalized only on the first user edit, which is the same rule as Markdown ("write only on user edits").

## Before code

0. **Contracts** (`../README.md` rule 5), landed together with this doc, `../VISION.md` where it changes, and each affected `BLOCK.md`. The 2a contracts (`canvas.ts` format types, `reference-index.ts`, `operation-stack`, PaneContent `brokenReferences`) land first; the `canvas-document` API, `media-protocol`, PaneContent `canvas`, the CSP and the card-size key land at the start of 2b, once the StrataCanvas code they port has been read.
   - `src/contracts/canvas.ts`: JSON Canvas 1.0 types (text, file, link and group nodes; edges) with unknown fields carried through; the `canvas-document` API (load, apply a command, undo, redo, change events); the command-object union.
   - `src/contracts/reference-index.ts`: a reference location (source file, kind, source range or node id, raw target, resolved target or broken); `refs:incoming`, `refs:planMove` (rewrites per file, HTML links listed, files skipped), `refs:broken`; event `refs:changed`.
   - `src/contracts/media-protocol.ts`: the `canvas-file://` URL shape for a workspace path.
   - `operation-stack`: `ops:move` takes whether to rewrite references; `ops:repairReference` for the `referenceRepair` kind the contract already names.
   - `views.ts`: PaneContent `canvas` and `brokenReferences`.
   - `src/shared/security/csp.ts`: `canvas-file:` for images and media.
   - `config/behavior.json`: size of a new card (VISION §1: card defaults come from config), with the schema and the Initial Config Values table.

## Milestone 2a — Reference index and move integrity

1. **`canvas-format` (shared utility, not a block).** `src/shared/canvas-format/`: parse and serialize JSON Canvas 1.0 per decision 5. Malformed nodes or edges from an agent are kept as opaque values, never dropped and never a crash. Used by `reference-index` (main) and `canvas-document` (renderer).
2. **HTML reference extraction.** Relative `href` and `src` with source ranges, next to `md-bridge`'s link extraction (`src/shared/`).
3. **`reference-index`.** A `workspace-scanner` consumer, part of the open-time background pass, updated incrementally from watcher changes and the app's own writes. Resolves relative links against the source file's folder; resolves foreign `[[wikilinks]]` by file name and marks them ambiguous when more than one file matches; keys are case-folded where the platform needs it. Serves the `refs:*` channels.
4. **In-app rename and move.** The tree's rename and move ask `refs:planMove` first and show *Update N links in M files* (decisions 2 and 3). `ops:move` then moves and rewrites in one operation through `write-path`: Markdown by `md-bridge` target ranges, `.canvas` file nodes through `canvas-format`, HTML listed and never rewritten. Folder moves and case-only renames are covered. One undo reverts the move and every rewrite, each file `mtime`-checked.
5. **Moves made outside the app.** Tombstones on watcher deletes (`tombstoneWindowMs`, `tombstoneMinBytes`, hash from history when it has one, else `largeFileHashEdgeBytes` for large binaries; exactly one tombstone and one create per hash). A match runs the same rewrite as an operation, and app-shell shows a toast with Undo. Anything else leaves broken references.
6. **Broken References panel.** A new renderer block, `broken-references` (added to `../VISION.md` §5). PaneContent `brokenReferences`: every broken Markdown link and `.canvas` file node with suggestions by file name; one click fixes it as a `referenceRepair` operation. Opened from the tree context menu.

## Milestone 2b — Whiteboards

1. **`media-protocol`.** Port `canvas-file://` with HTTP Range from StrataCanvas `electron/main.ts`; every request resolves through `access`, with a media-type allowlist.
2. **`canvas-document`.** A board on top of a `buffer-store` text buffer, parsed with `canvas-format`. Edits are command objects (add, move, resize, edit text, delete, connect, label, group) with per-canvas undo and redo. A command dirties the buffer; loading never does. Autosave, the `mtime` check, conflicts and history come from Phase 1 unchanged. An external change to a clean board reloads it and clears its undo stack (Clarification 8).
3. **`whiteboard-view`.** Port `InfiniteCanvas.tsx`, `CanvasNode.tsx`, `ConnectorLayer.tsx`, `cards/` and `utils/geometry.ts` (VISION §2) onto `canvas-document`: local-state pan and zoom, culling by `cullingMarginPx`, placeholders below `lowDetailZoom`, stable props, only the entered card mounted. File cards show a note preview, media through `canvas-file://`, and a static placeholder for HTML until Phase 5. A file node whose target is missing keeps its place and offers *Locate*. A `.canvas` file in the tree opens in the Phase 1 pane as PaneContent `canvas`.
4. **Extract to Note File** (decision 4).
5. **Probes.** `panZoom` and `boardMemory` against the bench board, added to the bench runner.
6. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, and this doc's progress table, in the same change as the code.

## Performance budget rows owned

`panZoom`, `boardMemory` (without live HTML; Phase 5 re-verifies with it).

## Tests

- `.canvas` round trip: load → save with no edits writes nothing; load → edit → save → reload yields an identical model; a hand-written JSON Canvas file from the spec opens; unknown fields, key order and indentation survive an edit; malformed nodes survive untouched.
- Reference index over a fixture workspace: Markdown links, images and definitions, wikilinks (unique, ambiguous, missing), `.canvas` file nodes, HTML `href`/`src`; incremental updates from watcher changes.
- Link-rewrite and move-detection tests over a fixture workspace covering the size-floor exclusion, the exactly-one-each-side rule, case-only renames, folder moves, HTML listed but untouched, a dirty buffer skipped (decision 2), and one undo restoring every file.
- Per-canvas undo: command-object undo/redo, external-change stack reset.
- `media-protocol`: Range requests, denied paths, media-type allowlist.

## Done when

Owned budget rows pass on the bench board, tests pass, and an agent-generated `.canvas` file written to disk opens as a board with no app involvement.

## Progress

| Task | State |
| :--- | :--- |
| 0 Contracts | Done. 2a: `canvas.ts` (format types), `reference-index.ts`, `ops:move` options and `ops:repairReference`, PaneContent `brokenReferences`, `WriteSource` `rewrite` (a link rewrite stays its own history version). 2b: the `canvas-document` API and command union in `canvas.ts`, `media-protocol.ts`, PaneContent `canvas` with `WhiteboardViewProps`, `fs:readPreview` (file-card previews that are not buffer reads), `TREE_DRAG_TYPE`, and the board keys in `config/behavior.json` (`newCardSize`, `minCardSize`, `canvasMinZoom`/`canvasMaxZoom`, `dragThresholdPx`, `cardPreviewBytes`, `cardUpgradesPerFrame`). The CSP already allowed `canvas-file:` from Phase 0 |
| 2a.1 `canvas-format` | Done |
| 2a.2 HTML reference extraction | Done, with a fast Markdown scanner beside it (`src/shared/references/scan.ts`): remark over every note would not fit `indexOnOpen` |
| 2a.3 `reference-index` | Done |
| 2a.4 In-app rename and move | Done. A moved note's own relative links are rewritten too, so they keep pointing at the same files |
| 2a.5 External moves | Done. Wikilinks are not rewritten after an outside rename: by the time it is seen, the old name resolves to nothing |
| 2a.6 Broken References | Done |
| 2a follow-up | The reference index kept every scanned note's text alive through sliced link targets (about 200 MB of main heap on the bench workspace). Targets are now copied |
| 2b.1 `media-protocol` | Done |
| 2b.2 `canvas-document` | Done |
| 2b.3 `whiteboard-view` | Done. Ported onto plain CSS and tokens (StrataCanvas used Tailwind). Text cards edit their Markdown in a plain text area until Phase 4; file cards preview notes and text, stream media, and show HTML and boards as placeholders. Groups render under edges and cards whatever their place in the file |
| 2b.4 Extract to Note File | Done |
| 2b.5 Probes | Reference machine, 2026-11-25: `panZoom` 60 fps with one dropped frame per run (one of 555 frames, read as 33.0 ms, passed; after Phase 3 one of 545, read as 33.4 ms, failed; the next run had none, longest 17.5 ms; a later run, 2026-11-25 before Phase 4, had one of 559, read as 33.2 ms, failed). A frame that misses one vsync at 60 Hz is 33.3 ms, so the 33 ms limit passes or fails a single dropped frame on timer jitter. `boardMemory` fails: 695 MB private (GPU process 349 MB, main 200, renderer 103, utility 11; working set 717 MB); after Phase 3, 654 MB (GPU 345, main 166, renderer 102, utility 11); before Phase 4, 653 MB (GPU 354, main 153, renderer 104, utility 11; working set 672 MB). Open: the GPU process is half of it; Phase 2 is not done until this row passes. After Phase 5a, a quiet run: `panZoom` 60 fps, 543 frames, longest 17.1 ms; `boardMemory` 629 MB private (GPU 345, main 145, renderer 99, utility 11; working set 646 MB). Both pass the relaxed budgets; `boardMemory` stays above `../VISION.md`'s initial value, which is the optimization target |
| 2b.6 Docs | Done |
