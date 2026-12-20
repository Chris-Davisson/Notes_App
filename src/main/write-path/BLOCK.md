# write-path

> **Process:** main.

## Purpose

Reads and changes workspace files, checks versions, records History and identifies app writes for the watcher. PDF, archive and SQLite inspection runs in worker threads.

## Contract

[`src/contracts/write-path.ts`](../../contracts/write-path.ts)

## Behavior

The inspection worker is bundled as `dist-electron/inspect-worker.cjs` and loaded from outside the packaged ASAR. PDF viewing uses the separate [media protocol](../media-protocol/BLOCK.md).

Buffer saves check a SHA-256 digest and modification time. Immediately before each rename attempt the app rechecks identity, size, modification and change times. New files and file copies use an exclusive hard link or an exclusive copy on volumes without hard links. Word and RTF overwrites require the exact version approved by `fs:backUpDocument` or produced in this session.

- Sync uses main-only `syncFile` to write exact bytes with expected hashes, the same path locks, history checks and atomic publication. Sync deletes require the expected hash for files and use nonrecursive removal for empty folders. Incoming edits go to `onSynced` so open buffers receive external changes.
- Saves preserve permission bits. Symlinked files read and write through to their workspace target without replacing the symlink (with no self-change suppression so the watcher reports the target's change). Self-change expectations are armed before the final atomic rename so self-writes never echo back. Folder moves, folder copies, and nested creates report newly created parent directories and non-ignored descendants in `onMutated`; case-only renames omit a `delete` event for the old casing so case-insensitive indexes retain relocated entries.
- Task undo checks the expected content hash before recording a deletion in History, then rechecks the file version before moving a newly created board to Trash.
- Word and RTF documents (`.docx`, `.rtf`) read as Markdown and write back in their native format over the existing file (`src/main/rich-docs/BLOCK.md`).
- `WriteTextRequest.source` is `app`, `restore`, or `rewrite` (an operation's link rewrite) for History.
- `fs:readPreview` (for board file cards) reads at most the requested byte cap, trimmed to a valid UTF-8 boundary, without notifying History.
- `fs:pdfPages` (board Fit to PDF) extracts PDF page dimensions including Flate-compressed object streams (`src/shared/pdf-pages`).
- `fs:readBytes`, `fs:inspectArchive`, `fs:readArchiveEntry`, `fs:inspectSqlite`, and `fs:querySqlite` provide read-only binary slices (`binaryChunkBytes`), archive/Office/EPUB inspection (`archivePreviewLimitBytes`, `src/shared/binary-formats`), and read-only `node:sqlite` inspection (`sqliteMaxRows`), all validated through `access`.
- PDF, archive and SQLite reads run in `inspect-core.ts`; the app runs each request in its own worker (`inspect-worker.ts` → `dist-electron/inspect-worker.cjs`, unpacked from asar), with up to `inspectMaxConcurrent` workers and a heap limit of `inspectMemoryLimitMb`. After `inspectTimeoutMs` the caller receives a timeout and the app requests termination; the worker keeps its slot until it exits. `terminate()` cannot interrupt a native call (a runaway SQLite query keeps its thread until the query ends), so a worker still running `inspectTimeoutMs` after that counts as stuck and gives up its slot. While `inspectMaxConcurrent` workers are stuck, new requests are refused at once with a message rather than queued behind them. Limits per request: files over `inspectFileLimitBytes` are not read, decompression stops at `inspectExpandedLimitBytes` in all (a compression bomb or an entry that understates its size gives `tooLarge`), listings keep `archiveEntryLimit` entries with the true total, SQLite counts stop at `sqliteCountLimit` (`rowCountCapped`), and queries read rows one at a time up to the cap. Access checks stay in main; tests run the core in process.

## Dependencies

access, watcher, history and reference-index (hooks composed in `src/main/workspace.ts`), rich-docs, config

## Budget rows owned

none

## Tests

`write-path.test.ts`: BOM/EOL byte-for-byte preservation, read-only large files, binary detection, UTF-8 preview slicing, `mtime` conflict, `EPERM`/`EBUSY` retry with doubling backoff, create/copy/move/trash through hooks, case-only rename via temp name, symlink escape denied, permission bits kept, symlinked file written through to target. `inspect.test.ts`: bounded byte slices, ZIP/DOCX inspection, read-only SQLite queries, and self-host architecture `.canvas` synthesis. `inspect-limits.test.ts`: size, expansion, entry and row-count limits, a lying ZIP entry, and the worker's timeout and exit handling. `inspect-queue.test.ts` checks delayed worker exits after timeouts. `scripts/desktop/inspect-check.mjs` checks the built and packaged worker. `src/main/workspace.test.ts` covers IPC wiring.
