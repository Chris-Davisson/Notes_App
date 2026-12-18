# terminal-host

> **Process:** main.

## Purpose

Runs terminal sessions through `node-pty`. The main process selects the shell, its environment and working directory.

## Contract

[`src/contracts/terminal.ts`](../../contracts/terminal.ts): `terminal:start`, `terminal:kill`, `terminal:input`, `terminal:resize`, `terminal:data`, `terminal:exit`.

## Behavior

- `start(id, cols, rows)` spawns the shell `chooseShell` picks (`terminalShell`, else PowerShell on Windows and the login shell elsewhere) in the workspace root (`access.root`), with `shellEnv` (app environment minus `ELECTRON_*`, plus `TERM=xterm-256color` and `COLORTERM=truecolor`). The renderer passes no program, arguments, environment, or folder.
- Ids must be UUIDs and sizes whole numbers up to 2000; an already running id stays running; no workspace, or `terminalMaxSessions` running, refuses.
- Output streams as `terminal:data`; exit emits `terminal:exit` and drops the session. `kill(id)` kills one shell when its tab closes; `killAll` runs on workspace close, renderer reload/crash, window close, and app quit.
- The package unpacks `node-pty` outside the main bundle. Windows and Linux load it on first terminal use. On macOS the watcher loads it before `@parcel/watcher`.
- `resize`, `input`, and `kill` guard against closed/exiting PTYs (`_boundClose`/`_emittedClose`/`_socket.destroyed`, closed `fd`, exited `pid`, unchanged size) and catch late errors from a PTY closing mid-call.
- On macOS, `ensureSpawnHelper` checks the execute bit on `spawn-helper` before spawning. A failed permission update returns a startup error.

## Dependencies

access (workspace root), config (`terminalShell`, `terminalMaxSessions`), `node-pty`

## Budget rows owned

none

## Tests

`terminal-host.test.ts` (fake spawn): shell in workspace root once per id, output relay, refused ids/sizes/no-workspace/session-limit, kill one, kill all, shell exit, shell choice per platform, sanitized environment, macOS spawn-helper made executable.
