# reference-index

> **Process:** main.

## Purpose

Maps target paths to every referencing location across the workspace; plans move/rename rewrites; detects external moves via tombstones; powers Broken References, Links panel, and Context Bundles (`docs/VISION.md` Clarification 7).

## Contract

[`src/contracts/reference-index.ts`](../../contracts/reference-index.ts); JSON Canvas types in [`src/contracts/canvas.ts`](../../contracts/canvas.ts).

## Behavior

- **Sources.** `.md`, `.markdown`, `.mdx`, and `.kanban` (links, images, reference definitions, `[[wikilinks]]`), `.canvas` and `.page` (file nodes, through `src/shared/canvas-format`), `.html` and `.htm` (relative `href`/`src`). Markdown is read with the fast scanner in `src/shared/references/scan.ts`, not `md-bridge`: parsing every note with remark at open would blow `indexOnOpen`. The scanner copies every target it returns (`detach`) so sliced strings never retain full note buffers in memory. The scanner finds at least what `md-bridge` finds (checked over the corpus) and may find more. Anything that acts on a reference re-reads the file with `md-bridge` first: Broken References confirmation, move rewrites, and repairs.
- **Resolution.** Markdown and HTML targets resolve against the source file's folder, or the workspace root when starting with `/`, returning the target file's canonical on-disk path when it exists on case-insensitive filesystems. `#fragment`, `?query`, percent-encoding, and backslash escapes are handled as `md-bridge` does. `.canvas` and `.page` file nodes hold workspace paths. Wikilinks resolve by file name, lower-cased, narrowed by any folders they name: one match resolves, more is `ambiguous`, none is `broken`. Rewrites encode literal hashes and percent signs before reattaching the original query and fragment. Path references keep their target whether or not it exists, so a file reappearing fixes them.
- **Building and updating.** A `workspace-scanner` consumer in the open-time background pass. After that, watcher changes (`external`) and `write-path` mutations (`self`) mark files dirty; dirty files re-read in chunks, yielding between them, and every query waits for pending re-reads first. `afterWrite` hands over the text, so an app write costs no read. `afterMove` moves the index's records to the new paths and re-reads moved notes, whose relative links now resolve from another folder.
- **Hashes** for move detection: the scanner's byte hash for files within `textSizeLimitBytes`, else sha256 of size plus the first and last `largeFileHashEdgeBytes`.
- **Moves made outside the app.** An external delete leaves a tombstone of the file's hash and size, and an external create is hashed when re-read. Files at or under `tombstoneMinBytes` never participate. Deletes and creates are grouped by hash. Once `tombstoneWindowMs` has passed since a group's first event, the group counts as a move only if it holds exactly one delete and one create at different paths. One timer runs at a time, and only while groups are open: no polling. Settled moves go to `onMovedOutside` in one batch; `src/main/workspace.ts` hands them to `operation-stack` and emits `refs:movedOutside`.
- **Move planning** (`refs:planMove`, `prepareRewrite`). Affected files are those referencing into the moved file or folder, plus moved notes and HTML pages with relative links. Wikilinks resolve against the workspace before the move. Each file is rewritten in memory with `md-bridge` (`src/shared/references/rewrite.ts`) to count exactly. Image moves update relative HTML image paths in parsed `src` and `href` attributes. Other HTML links are listed for review. Files with unsaved edits (`skip`) and links `md-bridge` cannot locate exactly are reported as skipped.
- **Broken References** (`refs:broken`). Broken and ambiguous references in notes and boards; HTML is omitted from this panel. Markdown candidates are kept only if `md-bridge` finds the same target in that file. Suggestions are existing files with the same name.
- **Links of one file.** `refs:incoming` and `refs:outgoing` (resolved references), plus `refs:boardNeighbours` (every board edge touching a card showing the file, with the card at the other end). Used by `links-panel` and `context-bundler`. These come from the fast scanner; nothing is rewritten without `md-bridge`.
- `refs:tasks` uses the saved board list and incoming Markdown links to find cards with source anchors. Reading those boards supplies current titles, lists and completion state.
- `md-bridge` (remark) loads lazily on first use, so it adds nothing to startup.

## Dependencies

workspace-scanner, watcher (via `src/main/workspace.ts`), write-path (hooks and mutation changes), md-bridge, access, config

## Budget rows owned

none (`indexOnOpen` covers the background pass it runs in)

## Tests

`reference-index.test.ts` (real temp folders, scanner and write-path wired as in the app): every reference kind mapped to its target including root notes; broken and ambiguous references confirmed by `md-bridge` with suggestions; updates from app writes, outside edits and deletes; move planning with HTML listed and unsaved/unlocatable links skipped; folder move with every rewrite as one operation and one undo; case-only folder renames (including binary assets and multi-chunk queues) and folder copies; wikilinks following a rename; link repair; outside-move detection on an injected clock (one-to-one match, size floor, exactly-one-each-side rule, create after window). `src/shared/references/references.test.ts` and `src/shared/canvas-format/canvas-format.test.ts` cover scanners, path rules, rewrites, and JSON Canvas; `scripts/md-corpus/scan.test.ts` checks the scanner against `md-bridge` over the corpus.
