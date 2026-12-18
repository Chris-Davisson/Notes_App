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

The backend is selected explicitly per platform (`nativeBackend`) so `@parcel/watcher` never blocks the main process probing synchronously for Watchman. `src/main/workspace.ts` subscribes after the initial directory listing without delaying tree display; `workspace-scanner`'s `reconcile` catches changes missed before watch attach. On macOS, `@parcel/watcher` loads lazily after `node-pty` so `pty.node`'s exception-aware `Napi::details::CallbackData::Wrapper` wins dyld weak-symbol coalescing instead of `watcher.node`'s no-exceptions copy aborting on C++ throws. Always unsubscribe before quitting so native teardown never aborts the process.

`superviseWatcher` keeps the subscription alive. A native error (dropped events, a lost root) closes it, logs to the diagnostics log, and subscribes again after `watcherRestartBackoffMs` (doubling), up to `watcherRestartLimit` times; the workspace then runs `reconcile` to catch what changed in between. A subscription live for `watcherStableResetMs` earns back the allowance. After that, `watcher:state` is `failed`, the app shell says live updates stopped, and `watcher:retry` starts over. Only the watcher's own errors trigger this: still no polling.

## Tests

`watcher.test.ts` (real temp folders): external create/update/delete, ignore globs, self-write suppression, expected delete followed by external recreate. `supervise.test.ts`: bounded resubscribes with backoff, give-up and Retry, the stable reset, close during a slow subscribe, and native errors passed on.
