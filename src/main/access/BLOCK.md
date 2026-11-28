# access

> **Owning phase: Phase 1.** Process: main.

## Purpose

Granted folders and files, and workspace identity. Every path-taking IPC handler checks it.

## Contract

[`src/contracts/access.ts`](../../contracts/access.ts)

## Notes

Written from the contract and VISION Clarification 6, not ported: `graph_app` was not available to this session. Compare with StrataCanvas `electron/access.ts` before Phase 1 is marked done.

## Dependencies

none

## Budget rows owned

none

## Tests

`access.test.ts`: root containment, symlink escape (existing and new paths), stable id across restarts, Reattach History.
