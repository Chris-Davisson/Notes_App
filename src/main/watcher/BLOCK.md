# watcher

> **Process:** main.

## Purpose

Subscribes to workspace changes through `@parcel/watcher`, filters ignored paths and app writes, and reports external changes and subscription state.

## Contract

[Watcher contract](../../contracts/watcher.ts) covers `watcher:externalChanges`, `watcher:state` and `watcher:retry`.

## Dependencies

access, config

## Budget rows owned

`externalChangeVisible`, `idleCpu` — values in `config/budgets.json`.

## Behavior

The write path, startup reconciliation and native watcher share self-change expectations from the start of a workspace session. This covers writes made during subscription. A different event retires the old expectation.

`nativeBackend` selects FSEvents on macOS, the Windows backend on Windows and inotify on Linux. On macOS, `node-pty` loads before `@parcel/watcher`. The workspace waits for the first listing before subscribing. Closing drains outstanding subscriptions, unsubscriptions and event processing.

`superviseWatcher` reports `starting`, `live`, `restarting` or `failed`. Native errors and exceptions while processing a batch go to the supervisor. It closes the failed subscription and retries up to `watcherRestartLimit` times. The delay starts at `watcherRestartBackoffMs` and doubles. A live period of `watcherStableResetMs` resets the count. After the limit the workspace offers **Retry**.

A new subscription triggers a reconciliation scan. Files and subtrees that the scan cannot read retain their previous entries.

## Tests

`watcher.test.ts` (real temp folders): external create/update/delete, ignore globs, self-write suppression, expected delete followed by external recreate. `supervise.test.ts`: bounded resubscribes with backoff, give-up and Retry, the stable reset, close during a slow subscribe, native errors and recovery from a failed file status check.
