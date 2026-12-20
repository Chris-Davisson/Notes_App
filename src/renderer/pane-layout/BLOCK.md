# pane-layout

> **Process:** renderer.

## Purpose

Stores the split tree, tab order and active pane. `PaneLayoutView` renders the current layout and handles tab dragging, splits, Zen mode and session restoration.

## Contract

[`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts)

## Dependencies

config (`minPaneSizePx`). Renders pane content via `app-shell`'s `renderPane` and knows nothing about files or buffers.

## Budget rows owned

`openNote` — values in `config/budgets.json`.

## Behavior

Tabs share the workspace header height. The active tab scrolls into view. Left and Right cycle between tabs, and Home and End activate the first and last tab.

- `model.ts` is pure: `applyLayout(layout, command, newId)` returns the next layout or the same reference when unchanged. Splits nest only across directions: splitting a pane horizontally inside a row inserts a sibling in that row.
- Terminal tabs (`{ type: 'terminal', id }`) and blank new tabs (`{ type: 'newTab', id }`) match identity by `id`; splitting either creates a fresh `id`.
- Tool tabs (`search`, `settings`, `deletedFiles`, `brokenReferences`) are deduplicated per pane.
- `replace` replaces a tab in place (tree single-click), keeping its position and activating only if the replaced tab was active.
- `open` focuses an existing matching tab in the target pane, appends a `newTab` at the end of the strip, replaces an active `newTab` in place when opening other content, or inserts after the active tab. `retarget` follows renamed/moved files and folders; `closePaths` closes tabs under deleted paths.
- After removals, empty panes and single-child splits collapse while keeping at least one empty pane. When the active pane closes, focus moves to the preceding pane in reading order.
- `restoreLayout` validates and repairs saved sessions (validates all 8 `ViewMode` values, drops invalid entries, prunes empty panes, renormalizes split sizes, and applies `viewFor` to repair any file tab whose saved view is no longer allowed by `viewRuleFor`, keeping the tab id). `app-shell` persists the layout in workspace app state under `pane.layout`.
- `PaneLayoutView.tsx`: dividers resize live and commit one `resize` on release, respecting `minPaneSizePx`. Tabs drag via `application/x-notes-tab` onto tab bars to reorder/move or onto a pane edge band (`dropEdge`) to split. When `onNewTab` is provided, a `+` button sits beside the tab list (and stays pinned when tabs scroll). Tree rows drop onto a pane or its edge (`onDropPath`). Pointer-down focuses the pane; middle-click closes a tab.

## Tests

`model.test.ts`: opening/focusing, row/column splits, moving between panes, closing with collapse, retarget/closePaths, resize/setView/Zen, session restore & view repair, drop edges, terminal tab identity/splits/restore, replace in place.
