# Phase 3 — Multi-Pane Viewport Shell & Theming

> **Status: DONE.** Task list and progress below; decisions settled 2026-11-25, built and passed on the reference machine 2026-11-25. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

Replace the Phase 1 single pane with the split-pane/tabbed Viewport manager: clicking a file opens it in the active pane, and any pane renders any `(filePath, viewMode)`.

## Depends on

Phase 1 (buffers, tree, `app-shell`), Phase 2 (whiteboard as a file, so the Whiteboard View is just another view mode).

## Governs

- `../VISION.md` Clarification 3 (three-layer architecture and default view by extension)
- `../VISION.md` §1 goal 5 (modular viewports & customization) and the multiple-windows non-goal
- `../VISION.md` §1 Building Blocks (theme engine on `config/tokens.json`)
- `../VISION.md` §2 (`cards/file/registry.tsx` as the seed of `view-renderers`)

## Decisions

Settled 2026-11-25.

1. **Opening from the tree.** A click (or Enter) shows the file in the active pane's active tab, replacing what it showed; an empty pane, or a terminal tab, gets a new tab instead, and a pane already showing the file in its default view focuses that tab. A double-click, or *Open in New Tab* in the row's menu, opens the file as a new tab; a double-click within `treeDoubleClickMs` first puts back the tab its first click replaced. A replaced tab gets a new id, so its view waits for the new file's buffer hold. (Revised after Phase 7: v1 had every click open a new tab.)
2. **Buffer lifetime.** A buffer stays open while any tab in any pane shows its path, a board's file card included, and closes (after flushing its save) when the last one goes. Two panes on one file share its buffer; a board and a Code/Raw view of the same `.canvas` file can sit side by side, and an edit in the code view resets the board's undo, as an external change would (Clarification 8).
3. **Tool views are tabs.** History, Deleted Files, Broken References and the new Settings view open as tabs like files, so PaneContent becomes a tab's content.
4. **Session restore.** The layout, every pane's tabs, the active pane and Zen mode are saved per workspace in app state. At start only each pane's active tab loads; other tabs load when selected, so a large session does not slow `coldStart`.
5. **Themes and settings are app-wide.** The theme, typography (UI font, monospace font, base size) and custom themes live in app data, not in a workspace. A custom theme is a token-override JSON file in app data, the same shape as a `config/tokens.json` theme. The Settings tab holds theme, typography, and the per-workspace *Always update links* switch (Phase 2 decision 3 waited for this surface). The sidebar's width, set by dragging its right edge (double-click resets it to the token) within `sidebarWidthRange`, is an app-wide setting too (added after Phase 7).
6. **Keymap.** Default bindings live in `config/behavior.json`; Phase 3 has no remapping UI.
7. **PDF stays a placeholder.** Data/Media View covers images, SVG, video, audio and CSV. Showing a PDF needs Chromium's PDF plugin and a CSP frame source for `canvas-file:`, a security change of its own; until a later phase decides it, a PDF shows a placeholder. *Superseded by Phase 5 decisions 17–25 (5c): PDFs open in Chromium's viewer.*
8. **Code cards enter as Monaco.** Entering a code or plain-text file card on a board mounts Monaco on that file's shared buffer (`enterCardMonaco`). Note cards stay previews until Phase 4 (`enterCardRich`).

## Before code

0. **Contracts** (`../README.md` rule 5), landed with this doc's Ready edit, `../VISION.md` where it changes, and each affected `BLOCK.md`:
   - `src/contracts/view-renderers.ts`: `ViewMode` (`rich`, `web`, `code`, `media`, `board`), the default-view rule (Clarification 3), the props every renderer takes, and which modes a path can switch to.
   - `src/contracts/pane-layout.ts`: the layout tree (splits with direction and sizes, panes with tabs and an active tab), tab content (a file with its view mode, or a tool view), and the layout commands (open, split, close, move a tab, focus, resize, Zen).
   - `src/contracts/command-palette.ts`: a command (id, title, default binding, when it applies) and the registry.
   - `src/contracts/theme-engine.ts`: a theme (token overrides), typography settings, and the app-data channels that load and save them (`settings:*`).
   - `views.ts`: PaneContent replaced by tab content; `WhiteboardViewProps` gains what a card needs to mount Monaco.
   - `config/behavior.json`: the keymap, and the smallest pane size a split can be dragged to (with the schema and the Initial Config Values table).

## Milestone 3a — Panes and views

1. **`view-renderers`.** The `(filePath, viewMode)` registry, seeded from StrataCanvas `src/components/cards/file/registry.tsx`, and the default-view rule for every extension in Clarification 3. Renderers: Code/Raw (code-view), Whiteboard (whiteboard-view), Data/Media (new: image and SVG, video, audio through `canvas-file://`; CSV as a table; PDF placeholder per decision 7). Staging stand-ins, noted so no agent "fixes" them early: Rich Note shows Code/Raw until Phase 4; Live Web shows a static "opens in Phase 5" placeholder with a switch to Code/Raw. The pane header switches view mode among the modes a file allows.
2. **`pane-layout`.** A pure layout model (unit-tested) and its view: recursive row/column splits with draggable dividers, a tab bar per pane, tabs moved between panes by drag (onto a tab bar to move, onto a pane edge to split) or by command, closing a pane's last tab collapses the split, Zen mode shows only the active pane. One app window only.
3. **Shell and opening.** app-shell becomes the tree plus pane-layout. The tree opens files per decision 1; buffers open and close per decision 2; tool views open as tabs (decision 3). Conflict bars, the state label and History stay per pane.
4. **Session restore** (decision 4). Re-verify `coldStart` and `openNote` with the pane shell's test ids.

## Milestone 3b — Commands, themes, cards

5. **`command-palette`.** Commands from every block in one registry; a palette for commands and one for files (fuzzy over the tree's files); default hotkeys from the keymap (decision 6): open file, command palette, split right, split down, close tab, next and previous tab, focus pane by number, toggle view mode, toggle Zen, switch theme.
6. **`theme-engine`.** Tokens compiled to CSS custom properties at build stay the base; at run time the engine applies the chosen theme and typography as custom-property overrides on the root, so no component changes. Presets are the `config/tokens.json` themes; custom themes are override files (decision 5). Monaco's theme follows the tokens. The Settings tab.
7. **Code cards in Monaco** (decision 8). Only the entered card mounts an editor; leaving the card disposes it.
8. **Probes.** `enterCardMonaco` on a code file card of the bench board.
9. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, and this doc's progress table, in the same change as the code.

## Performance budget rows owned

`openNote`, `enterCardMonaco`, `coldStart` (re-verified with the pane shell).

## Tests

- Layout-model unit tests for split, tab, move-between-panes, close, and session restore.
- Theme override test: a token override changes the computed custom property with no component changes.
- Default-view tests for every extension rule in Clarification 3.
- Command registry and hotkey dispatch.
- Buffer lifetime: a buffer closes only when the last tab or card showing it goes.

## Done when

Owned budget rows pass on `bench/`, and a split with Monaco on one side and a `.canvas` board on the other works on the same workspace.

## Progress

| Task | State |
| :--- | :--- |
| 0 Contracts | Done: `view-renderers.ts`, `pane-layout.ts`, `command-palette.ts`, `theme-engine.ts` (with `settings:*`), buffer-store `hold`/`release`, `views.ts` (PaneContent gone; `renderCardEditor`), `keymap` and `minPaneSizePx` in `config/behavior.json` |
| 3a.1 `view-renderers` | Done. Rich Note shows Code/Raw and Live Web a static stand-in with *Show code*, as planned. SVG and CSV can switch to Code/Raw; a CSV table reads the file's buffer, so edits in another tab show at once |
| 3a.2 `pane-layout` | Done |
| 3a.3 Shell and opening | Done. A deleted file's tab closes once its buffer closes (at once when clean, after Accept Disk when in conflict); a rename in the tree retargets its tabs. File-kind rules moved to `src/shared/file-kind` for boards and view-renderers alike |
| 3a.4 Session restore | Done. A Phase 2 `pane.lastPath` opens as one tab |
| 3b.5 `command-palette` | Done. Hotkeys are dispatched in the capture phase; on Windows and Linux the app menu is gone so its Ctrl+W and Ctrl+R no longer shadow them (macOS keeps the app and Edit menus) |
| 3b.6 `theme-engine` | Done. Settings and custom themes in app data; a custom theme keeps only overrides of existing tokens with plain values |
| 3b.7 Code cards in Monaco | Done |
| 3b.8 Probes | Done. `enterCardMonaco` added; the bench board now has 20 code cards (each page's `app.js` or `style.css`). `waitForWorkspace` checks every frame in the page: Playwright's `waitForSelector` backs off to polls 500 ms apart, so `coldStart` read up to half a second late in every earlier phase. `coldStart` sets its own session first, in a launch of its own (one note under 100 KB in its default view, alone in one pane; `Probe.prepare`), and fails if another file is restored; before that, a run could restore the bench board. Reference machine, 2026-11-25: `coldStart` 1,024 ms (pane painted at 977), `openNote` 62 ms, `enterCardMonaco` 47 ms. Re-run 2026-11-25 before Phase 4, no tracked code changed: `coldStart` 1,335 ms (pane painted at 1,275, Monaco loaded at 1,194), `openNote` 93 ms, `enterCardMonaco` 55 ms. The split with Monaco and a board is covered by the e2e suite |
| 3b.9 Docs | Done |
