# history

> **Process:** main.

## Purpose

Stores text versions as content-addressed blobs and per-file JSONL logs. It seeds the initial versions, groups edits into sessions and keeps the store under a size limit.

## Contract

[`src/contracts/history.ts`](../../contracts/history.ts); implements `MutationHooks` from [`src/contracts/write-path.ts`](../../contracts/write-path.ts) and `ScanConsumer` from [`src/contracts/workspace-scanner.ts`](../../contracts/workspace-scanner.ts).

## Storage

Under `history/<workspace-id>/` in app data:

- `blobs/<sha256>`: the file's decoded text as UTF-8, BOM stripped (`history:readBlob` returns it as is). The hash is of those bytes, so for a file without a BOM it equals the scanner's byte hash, which seeding reuses.
- `log/<sha256 of the case-folded path>.jsonl`: one line per entry, `{ time, hash, source, size }`, plus `{ path }` path records. The first line is a path record, and a move appends one (the last wins). They are how Deleted Files and folder moves find a log by path. A torn last line is skipped on read.
- `index.json`: every log in one file, so an open reads one file instead of one per log. A cache, never the source of truth. Written after the open-time pass and on close, and trusted only when `index.dirty` is absent. The marker is written before the first log change after a snapshot, so a crash leaves it behind and the next open reads every log. Logs read on demand before the index loads, and logs renamed or removed then, win over the snapshot.

Blob and log writes are temp file then rename. Appends are plain appends; replacing a coalesced version and eviction rewrite the log.

## Behavior

Before acknowledging a recovery copy, `recordLocalUnsaved` reads its blob back inside the serial queue. It repairs a missing or damaged duplicate and reports failure if verification fails.

- **One serial queue** for every read or change of the in-memory index (hooks, watcher batches, seeding chunks, `history:*` calls), so nothing interleaves halfway.
- **Index.** Loads after `loadAfter` (`app-shell`'s first paint): from `index.json` when trusted, otherwise every log in queued chunks, yielding between them. Until that finishes, a single path's log is read on first use; folder moves and Deleted Files wait for it. Blobs that lose their last reference are deleted only once the index is complete, since an unread log may share them.
- **Hooks never fail the write they guard.** A history error is logged and the write goes ahead.
- **`beforeOverwrite`** reads the file and records it (`external`, or `initial` for a file with no log) unless its content equals the newest on-disk entry. `local-unsaved` entries are not on-disk content, and a `delete` marker matches nothing.
- **`afterWrite`** records `app` or `restore`. A `rewrite` (an operation's link rewrite) is recorded as `app` outside any typing session: the session before it closes, so the version before the rewrite stays, and typing after it starts a new one. **`beforeDelete`** reads and records every text file under the path as `delete`. **`afterMove`** renames the logs (every log under a moved folder), merging into an existing log at the target if a deleted file's history lives there.
- **External changes** from the watcher: created or updated files are read and recorded as `external` unless unchanged. A delete appends a `delete` marker that reuses the last on-disk version's blob, for the path and every log under it.
- **Baseline.** As a scanner consumer, history compares each entry's content hash with the newest on-disk entry (entries carry no mtime) and keeps the text of files that differ. After `onComplete`, which returns at once so the scan does not wait, it records them as `initial` in chunks of `SEED_CHUNK`, yielding with `setImmediate`. A path recorded since history started is skipped.
- **Coalescing** (`app` and `local-unsaved`, `historySessionIdleMs`, `historySessionIntervalMs`). Each file has one open session per kind. A write within the idle limit of the previous one, less than an interval after the open version started, replaces that version (its blob is dropped if unreferenced). Otherwise it appends a new open version. An `app` session closes when anything else is appended after it. A `local-unsaved` session survives `external` entries (an agent writing during a conflict) and closes on `app`, `restore`, `delete`, or `initial`, and when the buffer reads the file (`noteRead`, called by `fs:readText`). Sessions are in memory; a restart freezes them.
- **No age limit.** Versions stay however old they are until the size cap needs the room.
- **Size cap** (`historyMaxBytes`, unique blob bytes, or the profile's `historyLimits.versionsMiB`): after each record and after seeding, once the index is complete, the oldest entries across all files are evicted until under the cap. For a file that exists, its newest entry, its newest on-disk entry and a `local-unsaved` draft with no later `app` or `restore` entry are never evicted, so the total can stay above a very low cap. A deleted file protects nothing: its entries, `delete` last, go in time order with the rest, and an emptied log is removed. `setMaxBytes` (called by `workspace` when Settings change) applies a new cap at once.
- **Sweep** after seeding: blobs no entry references and leftover temp files are deleted.
- Word and RTF files (`.docx`, `.rtf`) are recorded as the Markdown produced by `rich-docs`. Files over `textSizeLimitBytes` and binaries are never recorded. `history:list` returns newest first; `history:listDeleted` lists logs whose newest entry is `delete` and whose path does not exist now. `history:changed` is emitted with the path after every log change.

## Dependencies

workspace-scanner (consumer), watcher (external changes, via `src/main/workspace.ts`), write-path (implements its `MutationHooks`), rich-docs, access (path resolution), config

## Budget rows owned

none

## Tests

`history.test.ts` (real temp folders, write-path and scanner wired as in the app): baseline seeding with one scanner read per file and none by history, large and binary files skipped, reseeding only changed files after a restart (BOM file included), session coalescing by interval and idle gap with replaced blobs removed, external changes never coalesced, unseen disk content recorded before an overwrite, `local-unsaved` coalescing across external writes and closed by a read or an app write, Deleted Files for app trash (file and folder) and external deletes, history following file and folder moves across a restart, versions of any age kept, a lowered cap evicting oldest first while keeping the on-disk version and an unreplaced draft but not a deleted file, size cap with newest entries kept, opening from the snapshot with no log reads and reading every log after a crash, changes and moves made before the index loads winning over the snapshot. `log.test.ts`: log round trip with a torn line, old entries and delete markers kept.
