# Phase 1 — Core Workspace, Live File Tree & Buffer Layer

> **Status: READY.** Task list and progress below. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

The working core: open a folder, see a live tree, open any text file in one Monaco pane, and edit it with autosave that is safe alongside agents. Built in two milestones so the file foundation is proven before history and conflict UX land on it.

## Depends on

Phase 0 (contracts, config, lint, bench runner).

## Governs

- `../VISION.md` Clarification 4 (no locks, watcher, write path, canonical paths, conflict rules)
- `../VISION.md` Clarification 6 (local file history, all of it)
- `../VISION.md` Clarification 1 ("External reloads keep your place", Code/Raw half only)
- `../VISION.md` Clarification 8 (only the workspace-level operation stack and its `mtime`-checked undo; per-buffer and per-canvas stacks land with their editors)
- `../VISION.md` §2 (the `access` and `write-path` ports) and §5 (process rules)

## Before code

0. **Contract amendments.** Two gaps between the Phase 0 contracts and the documents they serve. Land both first, updating the contract, this doc, `../VISION.md`, and the affected `BLOCK.md` in one change (`../README.md` rule 2).
   - **Large files open read-only.** `config/behavior.json#textSizeLimitBytes` says larger files open in Code/Raw read-only, but `fs:readText` returns `{ ok: false, reason: 'tooLarge' }` with no text, so `FileBuffer.readOnlyReason: 'tooLarge'` has nothing to show. Change: `fs:readText` returns `ok: true` with `readOnly: 'tooLarge'` on `TextFileContent`; binary files keep `reason: 'binary'`.
   - **History needs to know who wrote.** Clarification 6 records `app` and `restore` versions and coalesces app writes into sessions, but `MutationHooks` only has `beforeOverwrite`, `beforeDelete`, and `afterMove`, and `WriteTextRequest` has no source. Change: `WriteTextRequest.source?: 'app' | 'restore'` (default `app`) and `MutationHooks.afterWrite(path, text, source)`.

## Milestone 1a — Files

1. **`text-codec` (shared utility, not a block).** `src/shared/text-codec/`: decode bytes to `{ text, bom, eol }` (BOM stripped and recorded, `LineEnding` detected), encode back byte for byte, and sniff binary (NUL byte or invalid UTF-8 in the first chunk). Used by `workspace-scanner` and `write-path` so both decode the same way. Tests: CRLF, LF, mixed, BOM, invalid UTF-8, NUL; decode then encode returns the original bytes.
2. **`access`.** Port `electron/access.ts` and `src/__tests__/access.test.ts` from `graph_app` into `src/main/access/`. Opening a workspace grants its root; every path-taking IPC handler resolves a `WsPath` through `access` and rejects anything outside the root, symlink escapes included (realpath check). Workspace identity registry in app data: a UUID per absolute path, last-opened time, `access:openLastWorkspace`, `access:listReattachCandidates` (registered workspaces whose folder no longer exists), `access:reattach`. Emits `access:workspaceChanged`.
3. **App state.** `appState:get` / `appState:set` in the main bootstrap (`src/contracts/app.ts`; not a block): one JSON file per workspace id in app data, written atomically. Holds expanded folders and the last open file.
4. **`workspace-scanner`.** Walk the root skipping `watcherIgnoreGlobs`; stat every entry; read and hash (sha256) text files within `textSizeLimitBytes` through `text-codec`; stream `ScannedEntry` to registered consumers in order; resolve `start()` when every consumer's `onComplete` settles. Async reads with bounded concurrency so IPC stays responsive during the scan. Emits `scanner:progress`. `scanner:getEntries` returns the scan merged with watcher changes since.
5. **`watcher`.** One `@parcel/watcher` subscription per workspace with `watcherIgnoreGlobs`. Events become `FileChange` with a fresh stat and canonical `WsPath` (`wsPathFromAbsolute`, case-folded keys where the platform needs them), batched per watcher tick. Self-write suppression: an expectation from `expectSelfChange` drops every event that matches it (path plus mtime and size, or absence) until the next expectation for the same path replaces it; any other event for that path is external. Write-path temp files are never reported. No timers and no polling (`idleCpu`).
6. **`write-path`.** Port the atomic write and `mtime` check from `graph_app` `electron/main.ts`. `fs:readText` reads, stats, and decodes, returning the same `mtimeMs` the write check later compares against. `fs:writeText`: `expectedMtimeMs` mismatch returns `conflict`; otherwise encode, write a temp file in the same folder, rename over the target with `renameRetryCount` retries backing off from `renameRetryBackoffMs` (doubling) on `EPERM`/`EBUSY`. `createFile`, `createFolder`, `copy`, `move` (case-only renames through a temp name), `trash` (`shell.trashItem`). Every mutation calls `access` first, the `MutationHooks` (no-op until 1b) before or after as the contract says, and `watcher.expectSelfChange` last. The `fs` module and `shell` are injected so tests can fail them on purpose.
7. **`buffer-store`.** `src/renderer/buffer-store/` implementing `BufferStore`. `open` reads through `fs:readText`. Only `edit(..., 'user')` dirties a buffer. Autosave after `autosaveDebounceMs` of quiet writes with the buffer's `diskMtimeMs`, asynchronously, so typing never waits on it. A `conflict` result, or an external change to a dirty buffer, sets `conflict`, holds autosave, and emits `conflict`. An external change to a clean buffer re-reads and emits `reloaded { oldContent, newContent }`. `resolveConflict`: Accept Disk reloads, Keep Mine writes against the disk's new `mtime`. Large files open `readOnly` (task 0). `flushAll` on `app:flushBeforeClose`, then `app:flushComplete`; main delays window close until then, or until a new `closeFlushTimeoutMs` behavior key expires (add it to `config/`, the config schema, and the `../VISION.md` Initial Config Values table).
8. **`file-tree`.** Rows from `scanner:getEntries` plus `watcher:externalChanges`, applied incrementally. Folders first, then natural case-insensitive order; collapsed by default; no depth limit; expanded paths saved through app state per workspace. Virtualized with `@tanstack/react-virtual`. Create file and folder in any folder, inline rename, move by drag, duplicate (`name copy.ext`, then `name copy 2.ext`), delete to Trash. In 1a, rename and move call `fs:move`; task 1b.4 switches them to `ops:move`.
9. **`code-view`.** Add `monaco-editor` and port `src/monacoSetup.ts` from `graph_app` (workers bundled by Vite, nothing from a CDN, within `APP_CSP`). One Monaco model per buffer; language from the file extension; user edits call `edit(..., 'user')`. A `reloaded` event replaces the content, keeps cursor and scroll, and clears the undo stack (Clarification 1). Read-only buffers open read-only. Put the reload logic in a pure function so it can be unit-tested without Monaco.
10. **`app-shell`.** Open-folder action (`access:openWorkspaceDialog`); `access:openLastWorkspace` on start; the tree in the sidebar; one pane routing `PaneContent`: text files to `code`, everything else to `unsupported` (a placeholder until Phase 3); the last open file reopened from app state. Mark "tree visible" and "pane rendered" with stable test ids for the probes.
11. **Probes.** `coldStart`, `openNote`, `externalChangeVisible` in `scripts/bench/probes/`, using the app-shell test ids. `externalChangeVisible`: the probe writes a file in `bench/` and times until the tree row and the open pane show it. Re-run `idleCpu` with `bench/` open and the watcher running.

## Milestone 1b — Safety net

1. **`history`.** Clarification 6 in full under `history/<workspace-id>/` in app data: content-addressed blobs and one JSONL log per file. Implements `MutationHooks`: `beforeOverwrite` records the disk content if it isn't the newest entry; `afterWrite` records `app` or `restore`; `beforeDelete` records the last version for Deleted Files; `afterMove` renames the log. Subscribes to the watcher and records `external` changes. Registers as a `workspace-scanner` consumer and, after `onComplete`, seeds `initial` entries in low-priority chunks (yielding with `setImmediate`) for files whose content hash doesn't match their newest entry (entries carry no `mtime`), reusing the scanner's text. Coalescing with `historySessionIdleMs` and `historySessionIntervalMs` for `app` and `local-unsaved`; `external` is never coalesced. Retention by `historyFullRetentionDays` and `historyDailyRetentionDays`; total size capped at `historyMaxBytes`, oldest first, never a file's newest entry; unreferenced blobs removed. Files over `textSizeLimitBytes` and binaries are skipped. Serves the `history:*` channels and emits `history:changed`.
2. **Conflict snapshot.** `buffer-store` calls `history:recordLocalUnsaved` with the buffer's text the moment it detects a conflict, before emitting `conflict` or doing anything else.
3. **`conflict-bar`.** Shown in the pane for a buffer in `conflict`: Accept Disk / Keep Mine. Collapses to a pane-header indicator after `conflictFatigueCount` conflicts on one file within `conflictFatigueWindowMs`; the full bar returns after `conflictQuietMs` with no external write.
4. **`operation-stack`.** `ops:move` (write-path move plus the history log rename; Phase 2 adds link rewrites) and `ops:restore` (blob → `fs:writeText` with `source: 'restore'`; a deleted file is recreated). `ops:undo` checks the `mtime` of every touched file and returns `changedSince` unless `force`. `ops:list` and `ops:changed`. Switch the tree's rename and move to `ops:move`. A Recent Operations list in `app-shell` with Undo per entry.
5. **`history-view`.** `PaneContent` `history`: versions with time and source (You, External, Restore, Initial, Unsaved, Deleted), a Monaco diff against the current file, and Restore through `ops:restore`. `deletedFiles`: the Deleted Files list with Restore. Opened from the pane header and the tree context menu.
6. **Reattach History.** When an unregistered folder opens and `access:listReattachCandidates` is not empty, `app-shell` offers to reattach and calls `access:reattach`.
7. **Docs.** `ARCHITECTURE.md` state and layout, each block's `BLOCK.md` contract and tests, and this doc's progress table, in the same change as the code.

## Performance budget rows owned

`coldStart` and `openNote` (single-pane versions; Phase 3 re-verifies with the pane shell), `externalChangeVisible`, `idleCpu`. Add their probes to the bench runner.

## Tests

- Watcher, write path, and history over temp-directory fixtures (`@parcel/watcher` needs a real file system; failures such as `EPERM` come from the injected `fs`): `mtime` conflicts, self-write suppression, rename retry, case-only rename, coalescing, retention, log rename on move.
- Conflict-fatigue collapse writes `local-unsaved` before anything else, every time.
- `access` tests ported from StrataCanvas.
- Scanner reads each file once even with history registered as a consumer.
- `buffer-store`: dirty only on user edits; clean reload emits old and new content; a conflict holds autosave; `flushAll` settles every pending write.
- `file-tree`: collapsed by default; expansion restored per workspace; incremental updates; only visible rows render over the `bench/` tree.
- `text-codec`: decode then encode is byte-identical for every fixture.

## Done when

All owned budget rows pass on `bench/`, tests above pass, the `bench/` tree scrolls without jank, and an agent editing an open clean file shows up in the pane without a conflict bar.

## Progress

| Task | State |
| :--- | :--- |
| 0 Contract amendments | Done |
| 1a.1 `text-codec` | Done |
| 1a.2 `access` | Done; written from the contract, not yet compared with StrataCanvas |
| 1a.3 App state | Done |
| 1a.4 `workspace-scanner` | Done |
| 1a.5 `watcher` | Done |
| 1a.6 `write-path` | Done; written from the contract, not yet compared with StrataCanvas |
| 1a.7 `buffer-store` | Done |
| 1a.8 `file-tree` | Done |
| 1a.9 `code-view` | Done; `monacoSetup.ts` written fresh (no `graph_app`) |
| 1a.10 `app-shell` | Done, plus the basic `conflict-bar` |
| 1a.11 Probes | Done. Reference machine, 2026-11-24: all four owned rows pass (`coldStart`, `openNote`, `externalChangeVisible`, `idleCpu`) |
| 1b.1 `history` | Done |
| 1b.2 Conflict snapshot | Done; Accept Disk also records the text it discards |
| 1b.3 `conflict-bar` | Done |
| 1b.4 `operation-stack` | Done |
| 1b.5 `history-view` | Done |
| 1b.6 Reattach History | Done |
| 1b.7 Docs | Done |
| 1b bench follow-up | The restored file opens in parallel with the tree listing instead of after it. The open-time background pass (scanner contents, history index, watcher `reconcile`) waits for the new `app:workspaceShown` send (`src/contracts/app.ts`), so it no longer competes with `coldStart`. History's index loads from one snapshot file. The `idleCpu` probe now samples after the pass (main's `workspace:background` mark) and prints how long it took; `indexOnOpen` covers the pass itself. |
| `coldStart` | Passes. Reference machine, 2026-11-25 after 2a: 1,414 ms (`openNote` 65 ms, `externalChangeVisible` 66 ms, `idleCpu` 0.38%). Earlier runs failed at 2,566 ms and 1,507 ms; the row swings with time before any workspace work (`workspace:open` at 1,345, 567, then 458 ms) and with the size of `main.cjs`, which 2a had grown to 1.3 MB until remark moved to `md.cjs`. Phase 3 re-verifies it with the pane shell |
