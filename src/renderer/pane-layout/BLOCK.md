# pane-layout

> **Owning phase: Phase 3.** Process: renderer.

## Purpose

The split and tab layout: a pure model of splits, panes and tabs, its view (tab bars, dividers, drag and drop), Zen mode, and the saved session.

## Contract

[`src/contracts/pane-layout.ts`](../../contracts/pane-layout.ts)

## Dependencies

config (`minPaneSizePx`). It renders each pane's content through app-shell's `renderPane` and knows nothing about files or buffers.

## Budget rows owned

`openNote` — values in `config/budgets.json`.

## Notes

- `model.ts` is pure: `applyLayout(layout, command, newId)` returns the next layout, or the same object when nothing changed. Splits nest only across directions: splitting a pane in a row to the right adds a sibling to that row.
- A terminal tab (`{ type: 'terminal', id }`, Phase 7 decision 2) is the same content only with the same id; a split copy of one gets a new id, so it gets its own shell.
- Search (`{ type: 'search' }`, Phase 6 decision 6) is one tab per pane, like Settings.
- `replace` puts a tab in another's place (a tree click, Phase 3 decision 1), keeping its position and activating it only if the replaced tab was active.
- `open` focuses a tab in the target pane that already shows the same content (decision 1), otherwise adds one after the active tab. `retarget` follows a moved file or folder; `closePaths` closes the tabs of deleted files and folders.
- After any removal, empty panes go and so does a split left with one child; with no tab anywhere, one empty pane stays. When the active pane goes, the pane before it in reading order becomes active. A split or a move makes the receiving pane active.
- `restoreLayout` checks a saved layout and repairs what it can (bad tabs dropped, empty panes removed, sizes renormalized, a missing active tab or pane chosen). app-shell passes it the view rules, so a file tab whose view its file no longer offers opens in the default view and keeps its id (Phase 8 decision 6). app-shell saves the layout in workspace app state under `pane.layout`.
- `PaneLayoutView.tsx`: a divider resizes live and commits one `resize` on release, never below `minPaneSizePx`. Tabs drag as `application/x-notes-tab`: onto a tab bar to move, onto a pane's edge band (a quarter of its width or height, `dropEdge`) to split. A tree row dropped on a pane opens there, or in a new split at an edge (`onDropPath`). The pane under the pointer takes focus on pointer down. Middle-click closes a tab.

## Tests

`model.test.ts`: opening and focusing, split right and down, moves between panes, close with collapse, moves and deletes followed, resize, view and Zen (unchanged commands keep identity), restore with repair (a view the file no longer offers included), drop edges, terminal tabs (one per id, a split copy with its own id, restored), replace in place. The view is covered by the `openNote` probe.
