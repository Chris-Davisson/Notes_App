# conflict-bar

> **Owning phase: Phase 1b.** Process: renderer.

## Purpose

Accept Disk / Keep Mine, fatigue collapse, whole-file normalization diffs.

## State

Accept Disk / Keep Mine and fatigue collapse (Phase 1b), and the normalization bar (Phase 4).

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (ConflictBarProps, NormalizationBarProps). `onExpand` was added in 1b: clicking the collapsed indicator shows the full bar at once.

## Behavior

- `fatigue.ts` (`createConflictFatigue`): app-shell calls `onConflict` on every buffer-store `conflict` event. `conflictFatigueCount` conflicts on one file within `conflictFatigueWindowMs` collapse its bar to the pane-header indicator. `conflictQuietMs` with no further conflict restores the full bar and clears the count. Every conflict while a buffer is unresolved comes from an external write, so conflicts stand in for external writes.
- The collapse is safe because buffer-store records `local-unsaved` before it reports each conflict (`beforeConflict`), and before Accept Disk discards unsaved text (`beforeDiscard`). app-shell wires both to `history:recordLocalUnsaved`.

- `NormalizationBar.tsx` (Phase 4 decision 5): a rich-editor save that can only rewrite the whole file is held; the bar names it, counts the changed lines, shows them on request (`line-diff.ts`: removed and added lines with two lines of context, CRLF and LF lines alike), and offers *Keep editing* (the next edit tries a patch again) and *Save anyway*. The rich editor shows it above the note; it is never fatigue-collapsed.

## Dependencies

buffer-store, history

## Budget rows owned

none

## Tests

`line-diff.test.ts`: changed lines with context, gaps collapsed, line endings ignored. `fatigue.test.ts` (fake timers): collapse at the count within the window, case-folded paths, no collapse when spread wider than the window, quiet period restarts and restores, expand. `buffer-store.test.ts`: the snapshot comes before every conflict event, including while collapsed.
