# workspace-scanner

> **Process:** main.

## Purpose

Fast directory listing followed by a single startup read of every text file, streaming entries to registered consumers (`history`, `reference-index`, and `text-index`).

## Contract

[`src/contracts/workspace-scanner.ts`](../../contracts/workspace-scanner.ts)

## Notes

The reconciliation walk compares against the entry map at its start and skips paths updated by the live watcher or write path while the walk was in progress.

Listing (stat only) finishes first and resolves `listed`, which `scanner:getEntries` waits on. File contents are read only when consumers are registered; `history`, `reference-index`, and `text-index` all share one startup pass so every text file is read once. The content pass waits for `contentAfter` (`app:workspaceShown`) and reads four files at a time. Symlinks are not followed.

## Dependencies

access, watcher (`scanner:getEntries` merges its changes), config

## Budget rows owned

`coldStart` (tree-visible half) — values in `config/budgets.json`.

## Tests

`workspace-scanner.test.ts`: ignore globs, each file read once with multiple consumers, no reads without consumers, text limit and binary entries, change merging. `history.test.ts` checks one read per file with history registered.
