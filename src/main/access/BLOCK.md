# access

> **Owning phase: Phase 1.** Process: main.

## Purpose

Granted folders and files, and workspace identity. Every path-taking IPC handler checks it.

## Contract

[`src/contracts/access.ts`](../../contracts/access.ts)

## Notes

Written from the contract and VISION Clarification 6, not ported: `graph_app` was not available to that session. Compared with StrataCanvas `electron/access.ts` on 2026-12-04 (Phase 1 doc, StrataCanvas comparison): its single-file grants stay out, its traversal tests were added, and a dangling link is refused in `new` mode instead of passing as a free name.

## Dependencies

none

## Budget rows owned

none

## Tests

`access.test.ts`: root containment, `..` traversal and a look-alike sibling folder, symlink escape (existing and new paths), a dangling link, stable id across restarts, Reattach History.
