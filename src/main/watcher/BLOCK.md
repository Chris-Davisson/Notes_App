# watcher

> **Owning phase: Phase 1.** Process: main.

## Purpose

Recursive workspace watch, ignore globs, self-write suppression.

## Contract

[`src/contracts/watcher.ts`](../../contracts/watcher.ts)

## Dependencies

access, config

## Budget rows owned

`externalChangeVisible`, `idleCpu` — values in `config/budgets.json`.

## Notes

The backend is named per platform (`nativeBackend`). With `default`, @parcel/watcher first probes for watchman by spawning it synchronously, which froze the Electron main process for about 5 s on Windows. `src/main/workspace.ts` subscribes after the listing and does not wait for it before the tree shows; the scanner's `reconcile` covers the gap. Close it before quitting: tearing down with a live subscription aborts the process from native code.

## Tests

`watcher.test.ts` (real temp folders): external create/update/delete, ignore globs, self-write suppression, expected delete then external recreate. Each test first rewrites a warm-up file until the watcher reports it, because Windows can drop or delay events right after subscribing while other test files load the disk.
