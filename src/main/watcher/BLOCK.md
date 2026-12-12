# watcher

> **Process:** main.

## Purpose

Recursive workspace watch (`@parcel/watcher`), ignore globs, and self-write suppression (`docs/VISION.md` Clarification 4).

## Contract

[`src/contracts/watcher.ts`](../../contracts/watcher.ts)

## Dependencies

access, config

## Budget rows owned

`externalChangeVisible`, `idleCpu` — values in `config/budgets.json`.

## Notes

The write path, startup reconciliation and native watcher share self-change expectations from the start of a workspace session. This covers writes made during subscription. A different event retires the old expectation.

The backend is selected explicitly per platform (`nativeBackend`) so `@parcel/watcher` never blocks the main process probing synchronously for Watchman. `src/main/workspace.ts` subscribes after the initial directory listing without delaying tree display; `workspace-scanner`'s `reconcile` catches changes missed before watch attach. Always unsubscribe before quitting so native teardown never aborts the process.

## Tests

`watcher.test.ts` (real temp folders): external create/update/delete, ignore globs, self-write suppression, expected delete followed by external recreate.
