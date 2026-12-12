# access

> **Process:** main.

## Purpose

Granted folders and files, and workspace identity. Every path-taking IPC handler checks it.

## Contract

[`src/contracts/access.ts`](../../contracts/access.ts)

## Notes

Grants whole workspace roots (no single-file grants), enforces symlink and `..` containment inside the granted root, refuses dangling symlinks as free names in `new` mode, assigns stable UUID workspace ids across restarts, and supports Reattach History when a workspace folder moves on disk.

## Dependencies

none

## Budget rows owned

none

## Tests

`access.test.ts`: root containment, `..` traversal and a look-alike sibling folder, symlink escape (existing and new paths), a dangling link, stable id across restarts, Reattach History.
