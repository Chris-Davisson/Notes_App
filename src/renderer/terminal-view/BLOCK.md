# terminal-view

> **Owning phase: Phase 7.** Process: renderer.

## Purpose

Terminal tabs: which shell runs for each tab, and the xterm.js screen that shows it.

## Contract

[`src/contracts/terminal.ts`](../../contracts/terminal.ts); the tab content `{ type: 'terminal', id }` in [`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts).

## Behavior

- `sessions.ts` (main bundle, no xterm.js): one session per terminal id, created by the view that first shows it. It routes `terminal:data` and `terminal:exit`, holds output that arrives before a screen exists, and keeps the screen while the tab lives, since only a pane's active tab is mounted. `retain(ids)` (app-shell, on every layout change) kills the running shell and drops the screen of every tab that is gone (Phase 7 decision 4). `markRestored` flags tabs restored with the session.
- `TerminalView.tsx` (a lazy chunk with xterm.js and its fit addon): the first mount opens the screen, later mounts move its element into the new view. It fits the pane on resize, sends input and size, and follows the theme (`--color-terminal-*`, `bg`, `text`, `accent`, the mono font; decision 6). A new tab starts its shell at once; a restored one shows Start, and an exited or failed one Restart (decision 5).
- Keys: app hotkeys win (app-shell's capture-phase dispatcher sees them first). Ctrl+C copies when text is selected, else interrupts; Ctrl+Shift+C copies; Ctrl+V and Ctrl+Shift+V paste through the browser's paste event.

## Dependencies

The `notesApi` bridge, config (`terminalScrollback`), tokens, `@xterm/xterm`, `@xterm/addon-fit`.

## Budget rows owned

None.

## Tests

`sessions.test.ts`: start, output held for the screen, exit, killing closed tabs' running shells only, start failures, restored sessions.
