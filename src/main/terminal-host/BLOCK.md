# terminal-host

> **Owning phase: Phase 7.** Process: main.

## Purpose

Shells for terminal tabs, on node-pty. Main alone decides what runs (VISION §5 process rule 7).

## Contract

[`src/contracts/terminal.ts`](../../contracts/terminal.ts): `terminal:start`, `terminal:kill`, `terminal:input`, `terminal:resize`, `terminal:data`, `terminal:exit`.

## Behavior

- `start(id, cols, rows)` spawns the shell `chooseShell` picks (`terminalShell`, else PowerShell on Windows and the login shell elsewhere; Phase 7 decision 3) in the workspace root (`access.root`), with `shellEnv` (the app's environment minus `ELECTRON_*`, `TERM=xterm-256color`, `COLORTERM=truecolor`). The renderer passes no program, arguments, environment or folder (decision 5).
- Ids must be UUIDs and sizes whole numbers up to 2000; a running id stays running; no workspace, or `terminalMaxSessions` running, refuses.
- Output goes out as `terminal:data`; an exit as `terminal:exit`, and the session is forgotten. `kill(id)` (the tab closed) kills one shell; `killAll` runs when the workspace closes, the window reloads or its renderer goes, the window closes, and the app quits (decision 4).
- `node-pty` loads with the first terminal (`src/main/index.ts`, `createRequire`); it is external to `main.cjs` and unpacked from the asar archive (decision 7).
- On macOS, before node-pty loads, `ensureSpawnHelper` sets the execute bit on its `spawn-helper` (node-pty 1.1.0 ships the prebuilt one without it, and a spawn that fails on it took the whole app down on Chris's Mac, node-pty issue 845). If the bit cannot be set, the start fails with a message naming the `chmod +x` to run.

## Dependencies

access (the workspace root), config (`terminalShell`, `terminalMaxSessions`), `node-pty`.

## Budget rows owned

None.

## Tests

`terminal-host.test.ts` with a fake spawn: the shell in the workspace root once per id; output; refused ids, sizes, no workspace and the limit; kill one, kill all, a shell exiting; the shell choice per platform; the environment; the macOS spawn-helper made executable.
