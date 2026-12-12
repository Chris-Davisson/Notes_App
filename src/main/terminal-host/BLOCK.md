# terminal-host

> **Process:** main.

## Purpose

Shells for terminal tabs on `node-pty`. Main alone decides what runs (`docs/VISION.md` §4 process rule 7).

## Contract

[`src/contracts/terminal.ts`](../../contracts/terminal.ts): `terminal:start`, `terminal:kill`, `terminal:input`, `terminal:resize`, `terminal:data`, `terminal:exit`.

## Behavior

- `start(id, cols, rows)` spawns the shell `chooseShell` picks (`terminalShell`, else PowerShell on Windows and the login shell elsewhere) in the workspace root (`access.root`), with `shellEnv` (app environment minus `ELECTRON_*`, plus `TERM=xterm-256color` and `COLORTERM=truecolor`). The renderer passes no program, arguments, environment, or folder.
- Ids must be UUIDs and sizes whole numbers up to 2000; an already running id stays running; no workspace, or `terminalMaxSessions` running, refuses.
- Output streams as `terminal:data`; exit emits `terminal:exit` and drops the session. `kill(id)` kills one shell when its tab closes; `killAll` runs on workspace close, renderer reload/crash, window close, and app quit.
- `node-pty` stays external to `dist-electron/main.cjs` and is listed in `asarUnpack`. On Windows/Linux it loads lazily on the first terminal (`src/main/index.ts`, `createRequire`); on macOS `watcher` preloads it right before `@parcel/watcher` (after the startup listing) so dyld weak-symbol coalescing keeps `pty.node`'s exception-catching N-API callback wrapper instead of `watcher.node`'s no-exceptions copy.
- `resize`, `input`, and `kill` guard against closed/exiting PTYs (`_boundClose`/`_emittedClose`/`_socket.destroyed`, closed `fd`, exited `pid`, unchanged size) and catch late errors from a PTY closing mid-call.
- On macOS, before node-pty spawns, `ensureSpawnHelper` sets the execute bit on its `spawn-helper` (node-pty 1.1.0 ships the prebuilt one without it, and a spawn that fails on it crashes the app, node-pty issue 845). If the bit cannot be set, the start fails with a message naming the `chmod +x` to run.

## Dependencies

access (workspace root), config (`terminalShell`, `terminalMaxSessions`), `node-pty`

## Budget rows owned

none

## Tests

`terminal-host.test.ts` (fake spawn): shell in workspace root once per id, output relay, refused ids/sizes/no-workspace/session-limit, kill one, kill all, shell exit, shell choice per platform, sanitized environment, macOS spawn-helper made executable.
