# workspace-scanner

> **Owning phase: Phase 1.** Process: main.

## Purpose

One startup read of every text file; streams entries to registered consumers.

## Contract

[`src/contracts/workspace-scanner.ts`](../../contracts/workspace-scanner.ts)

## Notes

Listing (stat only) finishes first and resolves `listed`, which `scanner:getEntries` waits on. File contents are read only when a consumer is registered; history (1b) and reference-index (2a) are registered, so every open reads each text file once. The content pass waits for `contentAfter` (app-shell's first paint, in the app) and reads four files at a time. Symlinks are not followed.

## Dependencies

access, watcher (`scanner:getEntries` merges its changes), config

## Budget rows owned

`coldStart` (tree-visible half) — values in `config/budgets.json`.

## Tests

`workspace-scanner.test.ts`: ignore globs, each file read once with two consumers, no reads without consumers, text limit and binary entries, change merging. `history.test.ts` checks one read per file with history registered.
