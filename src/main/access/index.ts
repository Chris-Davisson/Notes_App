import { randomUUID } from 'node:crypto';
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import type { ReattachCandidate, WorkspaceInfo } from '../../contracts/access';
import type { WsPath } from '../../contracts/paths';
import { readJson, writeJsonAtomic } from '../app-data';

/**
 * Block: access (main). The granted workspace root, workspace identity, and the
 * path check every path-taking IPC handler runs (VISION Clarification 6,
 * "Workspace identity"; §5 process rule 1).
 */
export class AccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessError';
  }
}

interface RegistryEntry {
  id: string;
  path: string;
  label: string;
  lastOpenedMs: number;
}

interface Registry {
  version: 1;
  lastPath: string | null;
  entries: RegistryEntry[];
}

export interface AccessOptions {
  registryFile: string;
  caseInsensitive: boolean;
  newId?: () => string;
  now?: () => number;
}

export class Access {
  private registry: Registry = { version: 1, lastPath: null, entries: [] };
  private current: { info: WorkspaceInfo; root: string; isNew: boolean } | null = null;

  private constructor(private readonly options: AccessOptions) {}

  static async create(options: AccessOptions): Promise<Access> {
    const access = new Access(options);
    access.registry = await readJson<Registry>(options.registryFile, access.registry);
    return access;
  }

  get workspace(): WorkspaceInfo | null {
    return this.current?.info ?? null;
  }

  /** Real path of the open workspace root. */
  get root(): string | null {
    return this.current?.root ?? null;
  }

  private same(a: string, b: string): boolean {
    return this.options.caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
  }

  private within(child: string, root: string): boolean {
    if (this.same(child, root)) return true;
    const prefix = root.endsWith(sep) ? root : root + sep;
    return this.options.caseInsensitive ? child.toLowerCase().startsWith(prefix.toLowerCase()) : child.startsWith(prefix);
  }

  /** Grants and opens a folder, registering it on first open. */
  async open(folder: string): Promise<WorkspaceInfo> {
    const root = await realpath(folder);
    if (!(await stat(root)).isDirectory()) throw new AccessError(`Not a folder: ${folder}`);
    const now = (this.options.now ?? Date.now)();
    let entry = this.registry.entries.find((e) => this.same(e.path, root));
    const isNew = !entry;
    if (!entry) {
      entry = { id: (this.options.newId ?? randomUUID)(), path: root, label: basename(root), lastOpenedMs: now };
      this.registry.entries.push(entry);
    }
    entry.lastOpenedMs = now;
    this.registry.lastPath = root;
    await this.save();
    this.current = { info: { id: entry.id, label: entry.label }, root, isNew };
    return this.current.info;
  }

  close(): void {
    this.current = null;
  }

  /** The last opened folder, if it still exists. */
  async lastWorkspacePath(): Promise<string | null> {
    const last = this.registry.lastPath;
    if (!last) return null;
    return (await exists(last)) ? last : null;
  }

  /** Registered workspaces whose folders are gone; offered only right after a new folder is registered. */
  async reattachCandidates(): Promise<ReattachCandidate[]> {
    if (!this.current?.isNew) return [];
    const out: ReattachCandidate[] = [];
    for (const e of this.registry.entries) {
      if (e.id !== this.current.info.id && !(await exists(e.path))) out.push({ workspaceId: e.id, label: e.label, lastOpenedMs: e.lastOpenedMs });
    }
    return out.sort((a, b) => b.lastOpenedMs - a.lastOpenedMs);
  }

  /** Binds the open folder to an existing workspace id, so its history follows. */
  async reattach(workspaceId: string): Promise<WorkspaceInfo> {
    const cur = this.current;
    if (!cur) throw new AccessError('No workspace is open');
    const target = this.registry.entries.find((e) => e.id === workspaceId);
    if (!target) throw new AccessError(`Unknown workspace: ${workspaceId}`);
    this.registry.entries = this.registry.entries.filter((e) => e.id !== cur.info.id);
    target.path = cur.root;
    target.label = basename(cur.root);
    target.lastOpenedMs = (this.options.now ?? Date.now)();
    await this.save();
    this.current = { info: { id: target.id, label: target.label }, root: cur.root, isNew: false };
    return this.current.info;
  }

  /**
   * Absolute path for a workspace path. `existing` follows symlinks and rejects a
   * target outside the root; `new` checks the nearest existing ancestor instead.
   * A link counts as existing even when its target is gone, so a dangling link
   * is never taken for a free name: writing through it could create a file
   * outside the root (StrataCanvas's `realpathLenient` allowed that).
   */
  async resolve(path: WsPath, mode: 'existing' | 'new' = 'existing'): Promise<string> {
    const root = this.root;
    if (root === null) throw new AccessError('No workspace is open');
    const absolute = path === '' ? root : join(root, ...path.split('/'));
    let probe = absolute;
    if (mode === 'new') {
      while (!(await lexists(probe)) && this.within(probe, root) && !this.same(probe, root)) probe = dirname(probe);
    }
    let real: string;
    try {
      real = await realpath(probe);
    } catch {
      if (mode === 'new' && (await lexists(probe))) throw new AccessError(`Broken link: ${path}`);
      throw new AccessError(`Not found: ${path}`);
    }
    if (!this.within(real, root)) throw new AccessError(`Outside the workspace: ${path}`);
    return absolute;
  }

  private save(): Promise<void> {
    return writeJsonAtomic(this.options.registryFile, this.registry);
  }
}

/** Exists as an entry, a dangling link included. */
async function lexists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
