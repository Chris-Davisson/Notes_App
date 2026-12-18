# conflict-bar

> **Process:** renderer.

## Purpose

Shows Accept Disk and Keep Mine for external edits. A separate normalization bar displays a diff when a Rich edit requires whole-file serialization.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`ConflictBarProps`, `NormalizationBarProps`).

## Behavior

- `fatigue.ts` (`createConflictFatigue`): `app-shell` calls `onConflict` on every `buffer-store` `conflict` event. `conflictFatigueCount` conflicts on one file within `conflictFatigueWindowMs` collapse its bar to a quiet pane-header badge; clicking the badge (`onExpand`) or waiting `conflictQuietMs` without further conflicts restores the full bar.
- `buffer-store` attempts a History snapshot before each conflict, even when the bar is collapsed. A failed snapshot still shows the conflict. Accept Disk and Revert require a successful backup before discarding a draft.
- `NormalizationBar.tsx`: when a `rich-editor` save cannot patch individual blocks and falls back to whole-file re-serialization, it is held; the bar names the reason, counts changed lines, renders a collapsible line diff (`line-diff.ts`), and offers *Keep editing* or *Save anyway*. Never fatigue-collapsed.

## Dependencies

buffer-store, history

## Budget rows owned

none

## Tests

`line-diff.test.ts`: changed lines with context, collapsed gaps, line-ending normalization. `fatigue.test.ts` (fake timers): collapse at threshold, case-folded paths, spread conflicts don't collapse, quiet period restores, manual expand. `buffer-store.test.ts`: snapshot before every conflict including while collapsed.
