import type { TreeRow } from '../../contracts/file-tree';
import type { FileStat, WsPath, WsPathKey } from '../../contracts/paths';
import type { FileChange } from '../../contracts/watcher';
import type { TreeSort } from '../../contracts/theme-engine';
import { wsBasename, wsDirname, wsPathKey } from '../../shared/workspace-path';
import { childOrder, type ManualOrder } from './arrange';

/**
 * Tree state as flat maps: entries, children per folder, expanded folders.
 * `rows()` flattens only expanded folders, so a 10,000-file workspace costs
 * what is visible, not what exists.
 */
export class TreeModel {
  private readonly entries = new Map<WsPathKey, FileStat>();
  private readonly children = new Map<WsPathKey, WsPath[]>();
  private readonly sorted = new Set<WsPathKey>();
  readonly expanded = new Set<WsPathKey>();
  private cache: TreeRow[] | null = null;
  private sort: TreeSort = 'name';
  private manual: ManualOrder = {};

  constructor(private readonly caseInsensitive: boolean) {}

  key(path: WsPath): WsPathKey {
    return wsPathKey(path, this.caseInsensitive);
  }

  get(path: WsPath): FileStat | undefined {
    return this.entries.get(this.key(path));
  }

  files(): WsPath[] {
    const out: WsPath[] = [];
    for (const stat of this.entries.values()) if (stat.kind === 'file') out.push(stat.path);
    return out;
  }

  allEntries(): FileStat[] {
    return [...this.entries.values()];
  }

  setEntries(stats: readonly FileStat[]): void {
    this.entries.clear();
    this.children.clear();
    this.sorted.clear();
    for (const s of stats) this.add(s);
    this.cache = null;
  }

  apply(changes: readonly FileChange[]): void {
    for (const c of changes) {
      if (c.type === 'delete') this.remove(c.path);
      else if (!this.entries.has(this.key(c.stat.path))) this.add(c.stat);
      else {
        this.entries.set(this.key(c.stat.path), c.stat);
        // A newer modification time moves a file under a date order.
        if (this.sort !== 'name' && this.sort !== 'manual') this.sorted.delete(this.key(wsDirname(c.stat.path)));
      }
    }
    this.cache = null;
  }

  private add(stat: FileStat): void {
    const k = this.key(stat.path);
    this.entries.set(k, stat);
    const parent = this.key(wsDirname(stat.path));
    let list = this.children.get(parent);
    if (!list) this.children.set(parent, (list = []));
    list.push(stat.path);
    this.sorted.delete(parent);
  }

  private remove(path: WsPath): void {
    const k = this.key(path);
    if (!this.entries.has(k)) return;
    for (const child of this.children.get(k) ?? []) this.remove(child);
    this.entries.delete(k);
    this.children.delete(k);
    this.expanded.delete(k);
    const parent = this.key(wsDirname(path));
    const list = this.children.get(parent);
    if (list) this.children.set(parent, list.filter((p) => this.key(p) !== k));
  }

  /** The order setting and the dragged order; every folder re-sorts on next view. */
  setArrangement(sort: TreeSort, manual: ManualOrder): void {
    this.sort = sort;
    this.manual = manual;
    this.sorted.clear();
    this.cache = null;
  }

  /** A folder's children in the current order (`arrange.ts`): folders first, then natural, case-insensitive names unless sorted otherwise. */
  childrenOf(dir: WsPathKey): WsPath[] {
    const list = this.children.get(dir) ?? [];
    if (!this.sorted.has(dir)) {
      list.sort(childOrder(this.sort, (p) => this.entries.get(this.key(p)), Object.hasOwn(this.manual, dir) ? this.manual[dir] : undefined, this.caseInsensitive));
      this.sorted.add(dir);
    }
    return list;
  }

  rows(): readonly TreeRow[] {
    if (this.cache) return this.cache;
    const out: TreeRow[] = [];
    const visit = (dir: WsPathKey, depth: number) => {
      for (const path of this.childrenOf(dir)) {
        const stat = this.entries.get(this.key(path))!;
        const expanded = stat.kind === 'dir' && this.expanded.has(this.key(path));
        out.push({ path, name: wsBasename(path), kind: stat.kind, depth, expanded });
        if (expanded) visit(this.key(path), depth + 1);
      }
    };
    visit(this.key('' as WsPath), 0);
    this.cache = out;
    return out;
  }

  toggle(path: WsPath): void {
    const k = this.key(path);
    if (this.expanded.has(k)) this.expanded.delete(k);
    else if (this.entries.get(k)?.kind === 'dir') this.expanded.add(k);
    this.cache = null;
  }

  /** Expands or collapses `path` and all nested folders beneath it (`''` targets every folder). */
  setSubtreeExpanded(path: WsPath, open: boolean): void {
    const rootKey = this.key(path);
    for (const [k, stat] of this.entries) {
      if (stat.kind !== 'dir') continue;
      if (rootKey === '' || k === rootKey || k.startsWith(`${rootKey}/`)) {
        if (open) this.expanded.add(k);
        else this.expanded.delete(k);
      }
    }
    this.cache = null;
  }

  /** Expands every ancestor of `path`. */
  reveal(path: WsPath): void {
    for (let dir = wsDirname(path); dir !== ''; dir = wsDirname(dir)) this.expanded.add(this.key(dir));
    this.cache = null;
  }

  /** Project a confirmed disk move before the tabs follow it. The next scanner
   * snapshot reconciles metadata, but can arrive many keystrokes later. */
  move(from: WsPath, to: WsPath): void {
    const f = this.key(from);
    const source = this.entries.get(f);
    if (source?.kind === 'file') {
      this.apply([{ type: 'delete', path: from }, { type: 'create', stat: { ...source, path: to } }]);
      return;
    }
    if (source) {
      const destination = this.key(to);
      const stats: FileStat[] = [];
      for (const [key, stat] of this.entries) {
        if (key === f || key.startsWith(`${f}/`)) {
          stats.push({ ...stat, path: (to + stat.path.slice(source.path.length)) as WsPath });
        } else if (key !== destination && !key.startsWith(`${destination}/`)) {
          stats.push(stat);
        }
      }
      this.setEntries(stats);
    }
    for (const k of [...this.expanded]) {
      if (k === f || k.startsWith(`${f}/`)) {
        this.expanded.delete(k);
        this.expanded.add(this.key((to + k.slice(f.length)) as WsPath));
      }
    }
    this.cache = null;
  }

  expandedPaths(): string[] {
    return [...this.expanded];
  }

  setExpanded(keys: readonly string[]): void {
    this.expanded.clear();
    for (const k of keys) this.expanded.add(k as WsPathKey);
    this.cache = null;
  }
}
