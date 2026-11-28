# Phase 7 — Terminal Tabs

> **Status: READY.** Decisions settled 2026-11-26; built 2026-11-26, before Phase 6. See `../README.md` for rules and read order.

## Goal

A plain terminal in a tab: a real shell in the workspace folder, opened from a button at the top left of the sidebar, Ctrl+` or the palette, and handled like every other tab (split, move, close).

## Depends on

Phase 3 (panes, tabs, the command registry, theming).

## Governs

- `../VISION.md` §1 Non-Goals, "An IDE" (a terminal tab is in; a debugger, build runner and language servers stay out)
- `../VISION.md` §5 process rule 7

## Decisions

Settled 2026-11-26.

1. **Libraries.** xterm.js (`@xterm/xterm`, `@xterm/addon-fit`) draws the terminal in a lazy renderer chunk; Microsoft's `node-pty` runs the shell in main, on ConPTY on Windows and Unix pseudo-terminals elsewhere. `node-pty` ships prebuilt binaries for Windows and macOS on Node's stable addon interface, so Electron needs no rebuild; Linux builds it on install. Not the community prebuilt forks, which lag the official releases.
2. **A tab like any other.** The `>_` button at the top left of the sidebar, Ctrl+` (`newTerminal`) and the palette's New Terminal open a Terminal tab in the active pane. It splits, moves and closes like a file tab; a split copy gets a terminal of its own.
3. **Shell.** `terminalShell` when set; else Windows PowerShell on Windows, and the login shell elsewhere (`$SHELL`, then zsh, bash, sh; started with `-l` on macOS, as Terminal does). It starts in the workspace root.
4. **Lifetime.** Closing the tab kills its shell. Switching tabs keeps it, and keeps the screen (the xterm.js terminal outlives its view). Closing the workspace, reloading the window or quitting kills every shell.
5. **What the renderer can do.** Main chooses the shell, its arguments, its environment (the app's, minus `ELECTRON_*`, with `TERM=xterm-256color`) and its folder. The renderer can only start a shell for a tab id, type into it, resize it and close it, so a compromised renderer cannot name a program to run. Nothing starts on its own: a new tab starts its shell, a tab restored with the session shows Start. At most `terminalMaxSessions` run at once. App hotkeys win inside a terminal, as in every view; Ctrl+C copies when text is selected, and Ctrl+V pastes.
6. **Colours.** The 16 ANSI colours and the selection are tokens (`--color-terminal-*`) in both themes; the background, text and cursor use `bg`, `text` and `accent`. The terminal follows a theme switch.
7. **Budgets.** No new row. `node-pty` loads with the first terminal (it stays out of `main.cjs`, an external `require`), and xterm.js is its own chunk, so `coldStart` should not move.

## Tasks

1. **`terminal-host` (main):** sessions on node-pty, the shell choice, the IPC (decisions 3–5).
2. **`terminal-view` (renderer):** the session registry, the xterm.js view, the tab, the button, the command and hotkey, the colour tokens (decisions 2, 4–6).
3. **Packaging:** `node-pty` in `asarUnpack`, external in the main bundle.
4. **Docs.** `ARCHITECTURE.md`, both blocks' `BLOCK.md`, `../VISION.md` (Non-Goals, process rules, config table, block table, phase table), the contracts.

## Performance budget rows owned

None.

## Tests

- terminal-host: the configured shell in the workspace root, once per id; output relayed; bad ids and sizes, no workspace and the session limit refused; a tab's shell killed alone, every shell on `killAll`; an exiting shell forgotten; the shell choice per platform; the environment.
- terminal-view: output held until a screen exists; an exit marked; closed tabs' running shells killed; start failures explained; restored sessions marked.
- pane-layout: one tab per terminal id, a split copy with its own id, terminal tabs restored and bad ones dropped.

## Done when

On the reference machine a terminal opens from the button, runs PowerShell in the workspace folder, survives a tab switch, closes with its tab, and the bench rows do not move.

## Progress

| Task | State |
| :--- | :--- |
| 1 terminal-host | Done |
| 2 terminal-view | Done. On the VM (bash): the button and Ctrl+` open running terminals in the workspace root with `TERM=xterm-256color`; output and the same shell survive a tab switch; Ctrl+P opens the palette from inside; closing a tab, `exit` and quitting end their shells; a split gets its own shell; a restored tab waits for Start |
| 3 Packaging | Done in `package.json` and the main bundle; a packaged build is not yet run |
| 4 Docs | Done |
