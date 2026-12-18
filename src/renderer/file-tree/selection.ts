import type { TreeRow } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import { wsDirname, wsIsWithin } from '../../shared/workspace-path';

/**
 * Pure multi-selection and keyboard navigation logic for `file-tree`.
 * Supports single focus, Shift range selection (mouse and keyboard),
 * Cmd/Ctrl additive toggle selection, parent/child hierarchy stepping,
 * and nested-path deduplication for safe batch move/copy/trash operations.
 */

export interface TreeSelection {
  focused: WsPath | null;
  anchor: WsPath | null;
  selected: ReadonlySet<WsPath>;
}

export const EMPTY_SELECTION: TreeSelection = {
  focused: null,
  anchor: null,
  selected: new Set(),
};

export function selectSingle(path: WsPath): TreeSelection {
  return { focused: path, anchor: path, selected: new Set([path]) };
}

export function selectAllRows(rows: readonly TreeRow[], currentFocused: WsPath | null): TreeSelection {
  if (rows.length === 0) return EMPTY_SELECTION;
  const focused = currentFocused && rows.some((r) => r.path === currentFocused) ? currentFocused : rows[0]!.path;
  return {
    focused,
    anchor: rows[0]!.path,
    selected: new Set(rows.map((r) => r.path)),
  };
}

/** Toggle one item (`Cmd+Click` or `Ctrl+Click`) while updating focus & anchor to it. */
export function toggleItemSelection(state: TreeSelection, path: WsPath): TreeSelection {
  const next = new Set(state.selected);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return {
    focused: path,
    anchor: path,
    selected: next,
  };
}

/** Range-select rows between `state.anchor` (or fallback) and `targetPath` (`Shift+Click` / `Shift+Arrow`). */
export function selectRangeTo(
  rows: readonly TreeRow[],
  state: TreeSelection,
  targetPath: WsPath,
  additive = false,
  fallbackAnchor?: WsPath | null,
): TreeSelection {
  const targetIdx = rows.findIndex((r) => r.path === targetPath);
  if (targetIdx < 0) return selectSingle(targetPath);

  const anchorPath = state.anchor ?? state.focused ?? fallbackAnchor ?? targetPath;
  const rawAnchorIdx = rows.findIndex((r) => r.path === anchorPath);
  const anchorIdx = rawAnchorIdx >= 0 ? rawAnchorIdx : targetIdx;

  const lo = Math.min(anchorIdx, targetIdx);
  const hi = Math.max(anchorIdx, targetIdx);
  const next = additive ? new Set(state.selected) : new Set<WsPath>();
  for (let i = lo; i <= hi; i++) next.add(rows[i]!.path);

  return {
    focused: targetPath,
    anchor: rows[anchorIdx]!.path,
    selected: next,
  };
}

/** Steps focus to `targetIndex` (clamped to visible rows), either moving single selection or extending range with Shift. */
export function stepSelection(
  rows: readonly TreeRow[],
  state: TreeSelection,
  targetIndex: number,
  extendRange: boolean,
  fallbackAnchor?: WsPath | null,
): TreeSelection {
  if (rows.length === 0) return EMPTY_SELECTION;
  const clamped = Math.max(0, Math.min(rows.length - 1, targetIndex));
  const targetPath = rows[clamped]!.path;
  if (!extendRange) return selectSingle(targetPath);
  return selectRangeTo(rows, state, targetPath, false, fallbackAnchor);
}

/** Retarget focus and any selected descendants before reconciling a move's new row order. */
export function moveSelection(state: TreeSelection, from: WsPath, to: WsPath, caseInsensitive: boolean): TreeSelection {
  const relocate = (path: WsPath) => wsIsWithin(path, from, caseInsensitive) ? (to + path.slice(from.length)) as WsPath : path;
  return {
    focused: state.focused && relocate(state.focused),
    anchor: state.anchor && relocate(state.anchor),
    selected: new Set([...state.selected].map(relocate)),
  };
}

/** Prunes paths that are no longer visible in `rows`; keeps focus on the nearest surviving row if everything selected was deleted. */
export function reconcileSelection(rows: readonly TreeRow[], state: TreeSelection, previousRows?: readonly TreeRow[]): TreeSelection {
  if (rows.length === 0) return EMPTY_SELECTION;
  const visible = new Set(rows.map((r) => r.path));
  const kept = new Set<WsPath>();
  for (const p of state.selected) if (visible.has(p)) kept.add(p);

  let focused = state.focused && visible.has(state.focused) ? state.focused : null;
  if (!focused && state.focused && previousRows && previousRows.length > 0) {
    const oldIdx = previousRows.findIndex((r) => r.path === state.focused);
    if (oldIdx >= 0) {
      const candidate = rows[Math.min(oldIdx, rows.length - 1)];
      if (candidate) focused = candidate.path;
    }
  }
  // A file moved into a collapsed folder has no previous index under its new name.
  if (!focused && state.focused) {
    for (let parent = wsDirname(state.focused); parent; parent = wsDirname(parent)) {
      if (visible.has(parent)) {
        focused = parent;
        break;
      }
    }
  }
  if (!focused && kept.size > 0) focused = [...kept][0]!;
  if (kept.size === 0 && focused && state.selected.size > 0) kept.add(focused);

  const anchor = state.anchor && visible.has(state.anchor) ? state.anchor : focused;
  return { focused, anchor, selected: kept };
}

/**
 * Drops any path whose ancestor directory is also in `paths`, in visible tree
 * order, so batch Move / Copy / Trash never acts twice on a folder and its child.
 */
export function topLevelPaths(paths: Iterable<WsPath>, rows: readonly TreeRow[], caseInsensitive = false): WsPath[] {
  const order = new Map<WsPath, number>();
  rows.forEach((r, idx) => order.set(r.path, idx));
  const unique = [...new Set(paths)].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  return unique.filter((candidate) => !unique.some((other) => other !== candidate && wsIsWithin(candidate, other, caseInsensitive)));
}

/** Finds the parent folder row for `ArrowLeft` / `Cmd+ArrowUp`, or null at root. */
export function parentRowPath(path: WsPath): WsPath | null {
  const parent = wsDirname(path);
  return parent === '' ? null : parent;
}

/** Case-insensitive prefix search starting from `fromIndex` (wrapping around) for type-ahead navigation. */
export function findRowByPrefix(rows: readonly TreeRow[], query: string, fromIndex: number): number {
  const q = query.toLowerCase();
  if (!q || rows.length === 0) return -1;
  const start = Math.max(0, fromIndex);
  for (let offset = 0; offset < rows.length; offset++) {
    const idx = (start + offset) % rows.length;
    if (rows[idx]!.name.toLowerCase().startsWith(q)) return idx;
  }
  for (let offset = 0; offset < rows.length; offset++) {
    const idx = (start + offset) % rows.length;
    if (rows[idx]!.name.toLowerCase().includes(q)) return idx;
  }
  return -1;
}
