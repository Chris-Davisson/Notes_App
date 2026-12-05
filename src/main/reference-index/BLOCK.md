# reference-index

> **Owning phase: Phase 2.** Process: main.

## Purpose

Target path to referencing locations; move/rename rewrites; tombstones.

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts); JSON Canvas types in [`src/contracts/canvas.ts`](../../contracts/canvas.ts).

## Behavior

- **Sources.** `.md` and `.markdown` (links, images, reference definitions, `[[wikilinks]]`), `.canvas` (file nodes, through `src/shared/canvas-format`), `.html` and `.htm` (relative `href`/`src`). Markdown is read with the fast scanner in `src/shared/references/scan.ts`, not md-bridge: parsing every note with remark at open would blow `indexOnOpen`. The scanner copies every target it returns (`detach`): a slice of a note's text can share the whole note's memory, and the index would then keep the text of every note it scanned. The scanner finds at least what md-bridge finds (checked over the spike corpus) and may find more. Anything that acts on a reference re-reads the file with md-bridge first: the Broken References list, rewrites, repairs.
- **Resolution.** Markdown and HTML targets resolve against the source file's folder, or the workspace root when they start with `/`. `#fragment`, `?query` and percent-encoding are handled, and backslash escapes are resolved as md-bridge does. `.canvas` file nodes hold workspace paths. Wikilinks resolve by file name, lower-cased, narrowed by any folders they name: one match resolves, more is `ambiguous`, none is `broken`. Path references keep their target whether or not it exists, so a file reappearing fixes them.
- **Building and updating.** A `workspace-scanner` consumer in the open-time background pass. After that, watcher changes (`external`) and write-path mutations (`self`) mark files dirty; dirty files are re-read in chunks, yielding between them, and every query waits for the re-reads first. `afterWrite` hands over the text, so an app write costs no read. `afterMove` moves the index's records to the new paths and re-reads moved notes, whose relative links now resolve from another folder.
- **Hashes** for move detection: the scanner's byte hash for files within `textSizeLimitBytes`, else sha256 of size plus the first and last `largeFileHashEdgeBytes`.
- **Moves made outside the app.** An external delete leaves a tombstone of the file's hash and size, and an external create is hashed when it is re-read. Files at or under `tombstoneMinBytes` never take part. Deletes and creates are grouped by hash. Once `tombstoneWindowMs` has passed since a group's first event, the group counts as a move only if it holds exactly one delete and one create, at different paths. One timer runs at a time, and only while groups are open: no polling. All moves settled together go to `onMovedOutside` in one batch; `src/main/workspace.ts` hands them to operation-stack and emits `refs:movedOutside`.
- **Move planning** (`refs:planMove`, `prepareRewrite`). Affected files are those with a reference into the moved file or folder, plus moved notes and HTML pages with relative links (their own links change meaning when they move). Wikilinks are resolved against the files as they were before the move. Each file is rewritten in memory with md-bridge (`src/shared/references/rewrite.ts`) to count exactly. HTML is counted and listed, never rewritten. Files with unsaved edits (`skip`) and links md-bridge cannot locate exactly are reported as skipped.
- **Broken References** (`refs:broken`). Broken and ambiguous references in notes and boards; HTML is left out because it is never rewritten. Markdown candidates are kept only if md-bridge finds the same target in that file. Suggestions are existing files with the same name.
- **Links of one file** (Phase 6 decision 7). `refs:incoming` and `refs:outgoing` (the file's own references, resolved). `refs:boardNeighbours`: for each board with a card showing the file, the edges at that card, with the card at the other end (a file, a text card's first line, or another kind). The Links panel and context-bundler use them. These come from the fast scanner, so a link-shaped run inside code can show up; nothing is rewritten from them without md-bridge.
- md-bridge (remark) is loaded on first use, so it adds nothing to startup.

## Dependencies

workspace-scanner, watcher (via `src/main/workspace.ts`), write-path (hooks and mutation changes), md-bridge, access, config

## Budget rows owned

none (`indexOnOpen` covers the background pass it runs in)

## Tests

`reference-index.test.ts` (real temp folders, scanner and write-path wired as in the app): every reference kind mapped to its target, including notes at the workspace root; broken and ambiguous references confirmed by md-bridge with suggestions; updates from app writes, outside edits and deletes; move planning with HTML listed and unsaved and unlocatable links skipped; a folder move with every rewrite as one operation and one undo; wikilinks following a rename and a plain move leaving links broken; repairing a link. Moves made outside the app, on an injected clock: one-to-one match, size floor, the exactly-one-each-side rule, a create after the window. `src/shared/references/references.test.ts` and `src/shared/canvas-format/canvas-format.test.ts` cover the scanners, path rules, rewrites and the JSON Canvas reader; `scripts/md-corpus/scan.test.ts` checks the scanner against md-bridge over the corpus.
