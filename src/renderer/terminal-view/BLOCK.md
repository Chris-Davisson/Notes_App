# terminal-view

> **Process:** renderer.

## Purpose

Terminal tabs: manages per-tab shell sessions and renders them with `xterm.js` (`docs/VISION.md` §4 process rule 7).

## Contract

[`src/contracts/terminal.ts`](../../contracts/terminal.ts); `TabContent` `{ type: 'terminal', id }` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

- `sessions.ts` (main bundle, no `xterm.js`): creates one session per terminal id on first view, routes `terminal:data` and `terminal:exit`, buffers output arriving before screen mount, and keeps the `xterm.js` screen alive across tab switches. `retain(ids)` (called by `app-shell` on layout changes) kills shells and disposes screens for closed tabs. `markRestored` flags sessions restored from disk so they wait for Start rather than auto-spawning.
- `TerminalView.tsx` (lazy chunk with `@xterm/xterm` and `@xterm/addon-fit`): attaches and moves the terminal element across mounts, fits on pane resize, relays input/resize, and follows theme tokens (`--color-terminal-*`, `bg`, `text`, `accent`, `--font-mono`). New tabs start immediately; restored tabs show Start; exited/failed tabs show Restart.
- Keys: app hotkeys take priority via `app-shell`'s capture-phase dispatcher. `Ctrl+C` copies when text is selected, else sends interrupt; `Ctrl+Shift+C` copies; `Ctrl+V` / `Ctrl+Shift+V` paste via browser paste.
- A process can exit while its start request is pending. Keep that exit message and offer Restart when the reply arrives. The macOS desktop suite exercises startup with a short-lived process in place of the login shell.

## Dependencies

`src/renderer/ipc.ts`, config (`terminalScrollback`), tokens, `@xterm/xterm`, `@xterm/addon-fit`

## Budget rows owned

none

## Tests

`sessions.test.ts`: start, buffered output before mount, exit handling, killing closed tabs' shells only, start failures, restored sessions.
