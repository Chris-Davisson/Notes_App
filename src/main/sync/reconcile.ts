import type { WsPath } from '../../contracts/paths';
import type { SyncDirection } from '../../contracts/sync';
import { wsBasename, wsDirname, wsJoin } from '../../shared/workspace-path';
import { type Folder, type Manifest, hash } from './folder';

export interface SyncResult {
  baseline: Manifest;
  pushed: number;
  pulled: number;
  conflicts: WsPath[];
}

/** A client remembers the last agreed bytes. Never compare clocks across machines. */
export async function reconcile(local: Folder, remote: Folder, baseline: Manifest, direction: SyncDirection = 'now'): Promise<SyncResult> {
  const [here, there] = await Promise.all([local.list(), remote.list()]);
  const paths = new Set([...here.keys(), ...there.keys()]);
  const names = new Set<string>();
  for (const path of paths) {
    const key = path.toLowerCase();
    if (names.has(key)) throw new Error(`Check capitalization. Two paths match ${path}.`);
    names.add(key);
    const a = here.get(path), b = there.get(path);
    if (a && b && a !== b && [a, b].includes('dir')) throw new Error(`A file and a folder share the name ${path}. Rename one to continue.`);
  }

  const result: SyncResult = { baseline: new Map(), pushed: 0, pulled: 0, conflicts: [] };
  const removeDirs: WsPath[] = [];
  const target = direction === 'push' ? there : here;
  const availableCopy = (copy: WsPath, digest: string) => {
    if (!names.has(copy.toLowerCase())) return true;
    // An interrupted run can leave one or both conflict copies behind.
    const existing = [here.get(copy), there.get(copy)].filter(Boolean);
    return existing.length > 0 && existing.every(value => value === digest);
  };
  async function transfer(from: Folder, to: Folder, path: WsPath, old: string | null, next: string | null) {
    if (next === null) await from.confirmMissing(path);
    const bytes = next && next !== 'dir' ? await from.read(path, next) : undefined;
    if (bytes && hash(bytes) !== next) throw new Error(`Transfer failed for ${path}.`);
    await to.apply(path, old, next, bytes);
    if (to === local) result.pulled++;
    else result.pushed++;
  }

  // Create parents before children. Never let a folder deletion erase a new file.
  for (const path of [...paths].sort()) {
    const a = here.get(path) ?? null, b = there.get(path) ?? null, old = baseline.get(path) ?? null;
    if (a === b) {
      if (a) result.baseline.set(path, a);
      continue;
    }
    // Never acknowledge a change we didn't transfer. In particular, a pull
    // must leave a local edit (or deletion) available to the next push.
    if (direction !== 'now') {
      const source = direction === 'push' ? a : b;
      const destination = direction === 'push' ? b : a;
      if (destination !== old) {
        if (source !== old) result.conflicts.push(path);
        if (old) result.baseline.set(path, old);
        continue;
      }
      if (old === 'dir' && !source) {
        removeDirs.push(path);
        continue;
      }
      if (direction === 'push') await transfer(local, remote, path, b, a);
      else await transfer(remote, local, path, a, b);
      if (source) {
        target.set(path, source);
        result.baseline.set(path, source);
      } else target.delete(path);
      continue;
    }
    if (old === 'dir' && (a === 'dir' || b === 'dir')) {
      removeDirs.push(path);
      continue;
    }
    if (a !== old && b !== old) {
      // Concurrent edit/delete keeps the edit. For two edits, save the local
      // version beside both originals before replacing anything.
      result.conflicts.push(path);
      if (a && b) {
        const name = wsBasename(path);
        const dot = name.lastIndexOf('.');
        const stem = dot > 0 ? name.slice(0, dot) : name;
        const extension = dot > 0 ? name.slice(dot) : '';
        let copy: WsPath;
        let index = 0;
        do {
          copy = wsJoin(wsDirname(path), `${stem} (conflict ${a.slice(0, 10)}${index ? '-' + index : ''})${extension}`);
          index++;
        } while (!availableCopy(copy, a));
        const bytes = await local.read(path, a);
        if (!here.has(copy)) await local.apply(copy, null, a, bytes);
        if (!there.has(copy)) await remote.apply(copy, null, a, bytes);
        here.set(copy, a);
        there.set(copy, a);
        names.add(copy.toLowerCase());
        result.baseline.set(copy, a);
      }
    }
    const push = b === old || (a !== old && !b);
    const next = push ? a : b;
    if (push) await transfer(local, remote, path, b, a);
    else await transfer(remote, local, path, a, b);
    if (next) result.baseline.set(path, next);
  }
  for (const path of removeDirs.reverse()) {
    // A destination-only child can be absent from the shared baseline.
    const children = direction === 'now' ? result.baseline : target;
    const keep = [...children.keys()].some(child => child.startsWith(path + '/'));
    const localDir = here.has(path);
    if (keep) {
      // syncFile already creates missing ancestors.
      result.baseline.set(path, 'dir');
    } else if (localDir) await transfer(remote, local, path, 'dir', null);
    else await transfer(local, remote, path, 'dir', null);
    if (!keep && direction !== 'now') target.delete(path);
  }
  return result;
}
