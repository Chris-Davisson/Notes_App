# write-path

> **Owning phase: Phase 1.** Process: main.

## Purpose

The only mutation funnel: mtime check, history record, atomic write/rename/delete with Windows retry, watcher suppression.

## Contract

[`src/contracts/write-path.ts`](../../contracts/write-path.ts)

## Notes

Written from the contract, not ported (`graph_app` was not available). The self-change expectation is set before the final rename: a rename keeps the temp file's mtime, so the watcher cannot see the app's own write first.

`WriteTextRequest.source` is `app`, `restore`, or `rewrite` (an operation's link rewrite, Phase 2), for history.

`fs:readPreview` (Phase 2, board file cards) reads at most the bytes asked for, cut back to a whole UTF-8 character. It is not a buffer read, so unlike `fs:readText` it does not tell history.

`fs:pdfPages` (board Fit to PDF) reads a PDF and returns its page sizes from its page dictionaries, including those in Flate-compressed object streams (`src/shared/pdf-pages`); `unreadable` when it finds none. Not a buffer read either.

## Dependencies

access, watcher, history and reference-index (the hooks, composed in `src/main/workspace.ts`), config

## Budget rows owned

none

## Tests

`write-path.test.ts`: BOM/EOL byte for byte, read-only large files, binary, previews cut at a whole character, mtime conflict, EPERM/EBUSY retry with doubling backoff, create/copy/move/trash through hooks, case-only rename via temp name, symlink escape denied. `src/main/workspace.test.ts` covers the IPC wiring.
