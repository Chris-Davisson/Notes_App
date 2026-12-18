# access

> **Process:** main.

## Purpose

Validates the workspace registry, opens folders, checks paths against the active root and reattaches History when a folder moves.

## Contract

[`src/contracts/access.ts`](../../contracts/access.ts)

## Behavior

The workspace id persists across sessions. On load, the app checks each record in `workspaces.json` and only restores a last folder that matches a valid entry. When a record is damaged, the app backs up the original, reports the problem and keeps valid workspace identities. If the backup fails, the app blocks registry writes to protect the original. Each opening also gets a fresh `sessionId` for buffer IPC. A failed destination check leaves the active grant in place. Reattaching keeps the temporary identity’s History on disk.

Grants whole workspace roots (no single-file grants), enforces symlink and `..` containment inside the granted root, refuses dangling symlinks as free names in `new` mode, assigns stable UUID workspace ids across restarts, and supports Reattach History when a workspace folder moves on disk.

## Dependencies

none

## Budget rows owned

none

## Tests

`access.test.ts`: root containment, `..` traversal and a look-alike sibling folder, symlink escape (existing and new paths), a dangling link, stable IDs across restarts, Reattach History, invalid entries, partial registry recovery and backup failures.
