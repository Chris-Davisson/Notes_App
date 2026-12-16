import type { FileStat, WsPath } from '../../contracts/paths';
import type { TreeSort } from '../../contracts/theme-engine';
import { wsBasename, wsDirname, wsPathKey } from '../../shared/workspace-path';

/**
 * Block: file-tree. How a folder's children are ordered (Settings → Sort
 * files) and the hand-made order and pins kept per workspace in app state.
 * Folders come first in every order but Manual, where they go wherever they
 * are dragged. Pins and manual order follow renames and moves.
 */

/** Child names in the order they were dragged, per folder (case-folded folder path as the key). */
export type ManualOrder = Record<string, string[]>;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const created = (s: FileStat | undefined) => (s?.birthtimeMs && s.birthtimeMs > 0 ? s.birthtimeMs : s?.mtimeMs ?? 0);

/** A comparator for one folder's children. */
export function childOrder(
  sort: TreeSort,
  stat: (path: WsPath) => FileStat | undefined,
  manual: readonly string[] | undefined,
  caseInsensitive: boolean,
): (a: WsPath, b: WsPath) => number {
  const byName = (a: WsPath, b: WsPath) => collator.compare(wsBasename(a), wsBasename(b));
  const dirFirst = (a: WsPath, b: WsPath) => {
    const da = stat(a)?.kind === 'dir';
    const db = stat(b)?.kind === 'dir';
    return da === db ? 0 : da ? -1 : 1;
  };
  const fold = (name: string) => (caseInsensitive ? name.toLowerCase() : name);
  if (sort === 'manual') {
    const rank = new Map((manual ?? []).map((name, i) => [fold(name), i]));
    return (a, b) => {
      const ra = rank.get(fold(wsBasename(a)));
      const rb = rank.get(fold(wsBasename(b)));
      if (ra !== undefined && rb !== undefined) return ra - rb;
      // Placed items first; anything new or never dragged goes after them, folders first, by name.
      if (ra !== undefined || rb !== undefined) return ra !== undefined ? -1 : 1;
      return dirFirst(a, b) || byName(a, b);
    };
  }
  if (sort === 'modified') return (a, b) => dirFirst(a, b) || (stat(b)?.mtimeMs ?? 0) - (stat(a)?.mtimeMs ?? 0) || byName(a, b);
  if (sort === 'created') return (a, b) => dirFirst(a, b) || created(stat(b)) - created(stat(a)) || byName(a, b);
  return (a, b) => dirFirst(a, b) || byName(a, b);
}

/**
 * The folder's new manual order after dropping `moving` before or after
 * `anchor`. `current` is the folder's children as shown now, so the first
 * drag in a folder keeps everything else where it was.
 */
export function reorder(current: readonly string[], moving: readonly string[], anchor: string, where: 'before' | 'after', caseInsensitive: boolean): string[] {
  const fold = (name: string) => (caseInsensitive ? name.toLowerCase() : name);
  const out = current.filter((n) => !moving.some((m) => fold(m) === fold(n)));
  const at = out.findIndex((n) => fold(n) === fold(anchor));
  const index = at < 0 ? out.length : where === 'before' ? at : at + 1;
  out.splice(index, 0, ...moving);
  return out;
}

/** Order and pins after `from` became `to` (a rename, a move, or a folder's whole subtree moving). */
export function followMove(order: ManualOrder, pins: readonly WsPath[], from: WsPath, to: WsPath, caseInsensitive: boolean): { order: ManualOrder; pins: WsPath[] } {
  const key = (p: WsPath) => wsPathKey(p, caseInsensitive);
  const f = key(from);
  const within = (k: string) => k === f || k.startsWith(`${f}/`);
  const relocate = (p: WsPath) => (to + p.slice(from.length)) as WsPath;

  const next: ManualOrder = Object.create(null);
  for (const [dir, names] of Object.entries(order)) {
    next[within(dir) ? key(relocate(dir as WsPath)) : dir] = [...names];
  }
  const fromDir = key(wsDirname(from));
  const toDir = key(wsDirname(to));
  const oldName = wsBasename(from);
  const newName = wsBasename(to);
  const fold = (n: string) => (caseInsensitive ? n.toLowerCase() : n);
  if (next[fromDir]) {
    const i = next[fromDir].findIndex((n) => fold(n) === fold(oldName));
    if (i >= 0) {
      // A rename keeps its place; a move leaves this folder and lands last in the new one.
      if (fromDir === toDir) next[fromDir][i] = newName;
      else next[fromDir].splice(i, 1);
    }
  }
  return { order: next, pins: pins.map((p) => (within(key(p)) ? relocate(p) : p)) };
}
