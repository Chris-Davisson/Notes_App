# workspace-scanner

> **Process:** main.

## Purpose

Lists the workspace, passes eligible file contents to History and both indexes, and reconciles changes missed during watcher startup or recovery.

## Contract

[`src/contracts/workspace-scanner.ts`](../../contracts/workspace-scanner.ts)

## Behavior

The reconciliation walk compares against the entry map at its start and skips paths updated by the live watcher or write path while the walk was in progress. It keeps the previous entries for unreadable files and subtrees until it can confirm a change.

Listing (stat only) finishes first and resolves `listed`, which `scanner:getEntries` waits on. File contents are read only when consumers are registered; `history`, `reference-index`, and `text-index` all share one startup pass so every text file is read once. The content pass waits for `contentAfter` (`app:workspaceShown`) and reads four files at a time. Symlinks are not followed.

## Dependencies

access, watcher (`scanner:getEntries` merges its changes), config

## Budget rows owned

`coldStart` (tree-visible half) — values in `config/budgets.json`.

## Tests

`workspace-scanner.test.ts`: ignore globs, each file read once with multiple consumers, no reads without consumers, text limit and binary entries, change merging and unreadable subtrees during reconciliation. `history.test.ts` checks one read per file with history registered.
