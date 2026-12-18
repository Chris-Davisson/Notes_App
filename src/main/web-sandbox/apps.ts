import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { WsPath } from '../../contracts/paths';
import type { WebAccessScope, WebAppPermissions, WebAppState } from '../../contracts/web-sandbox';
import { wsPathKey } from '../../shared/workspace-path';
import { readJson, writeJsonAtomic } from '../app-data';

const ALLOWED_SCOPES = new Set<WebAccessScope>(['none', 'folder', 'workspace']);
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const MAX_ORIGINS = 32;
/** More pinned files than this fail closed: the grant pauses instead of trusting the rest. */
const MAX_DEPS = 5000;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Files that can run code inside a granted page. Each one a page loads is pinned like its entry file. */
export const PINNED_EXTENSIONS: ReadonlySet<string> = new Set(['html', 'htm', 'xhtml', 'js', 'mjs', 'cjs', 'wasm', 'svg']);

interface StoredGrant extends WebAppPermissions {
  approvedHash: string;
  /** SHA-256 of each code file (by path key) the approved page loaded. */
  deps?: Record<string, string>;
}

/** An entry whose grant a change just paused, by path key. */
export interface PausedEntry {
  entryKey: string;
  state: WebAppState;
}

const pausedState = (grant: StoredGrant): WebAppState => ({
  read: grant.read,
  write: grant.write,
  origins: [...grant.origins],
  hasGrant: true,
  paused: true,
});

type StoredFile = Record<string, Record<string, StoredGrant>>;

export const EMPTY_WEB_APP_STATE: WebAppState = {
  read: 'none',
  write: 'none',
  origins: [],
  hasGrant: false,
  paused: false,
};

/** Validates and normalizes an explicit `http:` or `https:` origin (no path, query, credentials, or wildcards). */
export function normalizeAllowedOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) {
    throw new Error('Enter a specific http:// or https:// origin (wildcards are not allowed).');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid origin "${raw}". Use e.g. https://api.open-meteo.com or http://127.0.0.1:11434.`);
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error('Only http:// and https:// origins are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Origins cannot include embedded credentials.');
  }
  if (!parsed.hostname) {
    throw new Error('Origin must include a hostname.');
  }
  return parsed.origin;
}

export function cleanWebAppPermissions(input: WebAppPermissions): WebAppPermissions {
  const read: WebAccessScope = ALLOWED_SCOPES.has(input.read) ? input.read : 'none';
  const write: WebAccessScope = ALLOWED_SCOPES.has(input.write) ? input.write : 'none';
  const seen = new Set<string>();
  const origins: string[] = [];
  for (const raw of input.origins ?? []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const norm = normalizeAllowedOrigin(raw);
    if (!seen.has(norm)) {
      seen.add(norm);
      origins.push(norm);
      if (origins.length >= MAX_ORIGINS) break;
    }
  }
  return { read, write, origins };
}

export const hasAnyGrant = (p: WebAppPermissions): boolean =>
  p.read !== 'none' || p.write !== 'none' || p.origins.length > 0;

export async function sha256File(absolutePath: string): Promise<string | null> {
  try {
    const bytes = await readFile(absolutePath);
    return createHash('sha256').update(bytes).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Persistent app-data store for per-file Live Web capabilities (`<userData>/web-apps.json`, `0o600`).
 * Never stored inside a workspace so untrusted/synced files can never self-authorize.
 */
export class WebAppGrantStore {
  private cache: StoredFile | null = null;
  private writes = Promise.resolve();
  /** Keys currently known to be paused due to an external edit (never auto-refreshed on subsequent edits). */
  private readonly pausedKeys = new Set<string>();

  constructor(
    private readonly file: string,
    private readonly caseInsensitive: boolean,
  ) {}

  private async load(): Promise<StoredFile> {
    if (!this.cache) {
      const raw = await readJson<unknown>(this.file, {});
      this.cache = cleanStored(raw);
    }
    return this.cache;
  }

  private pathKey(path: WsPath): string {
    return wsPathKey(path, this.caseInsensitive);
  }

  private compoundKey(workspaceId: string, path: WsPath): string {
    return `${workspaceId}\0${this.pathKey(path)}`;
  }

  private persist(data: StoredFile): Promise<void> {
    const run = this.writes.then(() => writeJsonAtomic(this.file, data, 0o600));
    this.writes = run.then(() => {}, () => {});
    return run;
  }

  async getState(
    workspaceId: string,
    path: WsPath,
    absolutePath: string,
    overlayActive = false,
  ): Promise<WebAppState> {
    const data = await this.load();
    const grant = data[workspaceId]?.[this.pathKey(path)];
    if (!grant || !hasAnyGrant(grant)) return { ...EMPTY_WEB_APP_STATE };

    const ck = this.compoundKey(workspaceId, path);
    if (this.pausedKeys.has(ck)) {
      return { read: grant.read, write: grant.write, origins: [...grant.origins], hasGrant: true, paused: true };
    }

    const diskHash = await sha256File(absolutePath);
    const mismatch = !overlayActive && diskHash !== null && diskHash !== grant.approvedHash;
    if (mismatch) this.pausedKeys.add(ck);

    return {
      read: grant.read,
      write: grant.write,
      origins: [...grant.origins],
      hasGrant: true,
      paused: mismatch,
    };
  }

  async setPermissions(
    workspaceId: string,
    path: WsPath,
    absolutePath: string,
    input: WebAppPermissions,
  ): Promise<WebAppState> {
    const cleaned = cleanWebAppPermissions(input);
    const data = await this.load();
    const pk = this.pathKey(path);
    const ck = this.compoundKey(workspaceId, path);
    const existing = data[workspaceId]?.[pk];
    const wasPaused = this.pausedKeys.has(ck);
    this.pausedKeys.delete(ck);

    if (!hasAnyGrant(cleaned)) {
      if (data[workspaceId]?.[pk]) {
        delete data[workspaceId]![pk];
        if (Object.keys(data[workspaceId]!).length === 0) delete data[workspaceId];
        await this.persist(data);
      }
      return { ...EMPTY_WEB_APP_STATE };
    }

    const hash = await sha256File(absolutePath);
    if (!hash) throw new Error(`Could not read ${path} to record approval.`);
    // Approving changed content (or a paused page) also approves the code it loads on the next load.
    const keepDeps = existing && !wasPaused && existing.approvedHash === hash;
    data[workspaceId] ??= {};
    data[workspaceId]![pk] = { ...cleaned, approvedHash: hash, deps: keepDeps ? { ...existing.deps } : {} };
    await this.persist(data);
    return { ...cleaned, hasGrant: true, paused: false };
  }

  async reapprove(workspaceId: string, path: WsPath, absolutePath: string): Promise<WebAppState> {
    const data = await this.load();
    const pk = this.pathKey(path);
    const grant = data[workspaceId]?.[pk];
    if (!grant || !hasAnyGrant(grant)) return { ...EMPTY_WEB_APP_STATE };
    const hash = await sha256File(absolutePath);
    if (!hash) throw new Error(`Could not read ${path} to re-approve.`);
    grant.approvedHash = hash;
    // The page's code files are recorded again as the re-approved page loads them.
    grant.deps = {};
    this.pausedKeys.delete(this.compoundKey(workspaceId, path));
    await this.persist(data);
    return { read: grant.read, write: grant.write, origins: [...grant.origins], hasGrant: true, paused: false };
  }

  async revoke(workspaceId: string, path: WsPath): Promise<WebAppState> {
    const data = await this.load();
    const pk = this.pathKey(path);
    this.pausedKeys.delete(this.compoundKey(workspaceId, path));
    if (data[workspaceId]?.[pk]) {
      delete data[workspaceId]![pk];
      if (Object.keys(data[workspaceId]!).length === 0) delete data[workspaceId];
      await this.persist(data);
    }
    return { ...EMPTY_WEB_APP_STATE };
  }

  /**
   * A save from the app's own editor (the renderer's `fs:writeText`). Keeps unpaused
   * grants smooth while the user edits the page or its scripts: re-pins the file as
   * an entry and as a dependency, but only while the disk still holds exactly the
   * bytes the editor wrote. Returns false when it doesn't, so the caller treats the
   * change like any other.
   */
  async onEditorSaved(workspaceId: string, path: WsPath, absolutePath: string, writtenHash: string): Promise<boolean> {
    if ((await sha256File(absolutePath)) !== writtenHash) return false;
    const data = await this.load();
    const ws = data[workspaceId];
    if (!ws) return true;
    const pk = this.pathKey(path);
    let dirty = false;
    for (const [entryKey, grant] of Object.entries(ws)) {
      if (this.pausedKeys.has(`${workspaceId}\0${entryKey}`)) continue;
      if (entryKey === pk && grant.approvedHash !== writtenHash) {
        grant.approvedHash = writtenHash;
        dirty = true;
      }
      if (grant.deps && Object.hasOwn(grant.deps, pk) && grant.deps[pk] !== writtenHash) {
        grant.deps[pk] = writtenHash;
        dirty = true;
      }
    }
    if (dirty) await this.persist(data);
    return true;
  }

  /**
   * Any other change to a file: outside edits, sync, agents, moves, or an unsaved
   * overlay. Pauses the grant of the file itself and of every approved page that
   * loaded it, when its bytes no longer match what was approved. Returns the
   * entries it newly paused.
   */
  async onFileChanged(workspaceId: string, path: WsPath, absolutePath: string): Promise<PausedEntry[]> {
    const data = await this.load();
    const ws = data[workspaceId];
    if (!ws) return [];
    const pk = this.pathKey(path);
    const related = Object.entries(ws).filter(([entryKey, grant]) =>
      hasAnyGrant(grant) && !this.pausedKeys.has(`${workspaceId}\0${entryKey}`) &&
      (entryKey === pk || (grant.deps !== undefined && Object.hasOwn(grant.deps, pk))));
    if (related.length === 0) return [];
    const hash = await sha256File(absolutePath);
    // A deleted file runs nothing; a recreated one is compared when it changes or loads.
    if (hash === null) return [];
    const paused: PausedEntry[] = [];
    for (const [entryKey, grant] of related) {
      const expected = entryKey === pk ? grant.approvedHash : grant.deps![pk];
      if (hash === expected) continue;
      this.pausedKeys.add(`${workspaceId}\0${entryKey}`);
      paused.push({ entryKey, state: pausedState(grant) });
    }
    return paused;
  }

  /**
   * A code file an approved page is loading from disk, before it is served. The
   * first load after approval records it; a later load with other bytes pauses the
   * grant, so the changed code never runs with the page's capabilities.
   */
  async checkDependency(workspaceId: string, entry: WsPath, path: WsPath, hash: string): Promise<WebAppState | null> {
    const data = await this.load();
    const grant = data[workspaceId]?.[this.pathKey(entry)];
    if (!grant || !hasAnyGrant(grant)) return null;
    const ck = this.compoundKey(workspaceId, entry);
    if (this.pausedKeys.has(ck)) return null;
    const deps = (grant.deps ??= {});
    const pk = this.pathKey(path);
    const prior = Object.hasOwn(deps, pk) ? deps[pk] : undefined;
    if (prior === hash) return null;
    if (prior === undefined && Object.keys(deps).length < MAX_DEPS) {
      deps[pk] = hash;
      await this.persist(data);
      return null;
    }
    this.pausedKeys.add(ck);
    return pausedState(grant);
  }
}

function cleanDeps(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [pathKey, hash] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof hash !== 'string' || !SHA256_HEX.test(hash) || !pathKey) continue;
    out[pathKey] = hash;
    if (++count >= MAX_DEPS) break;
  }
  return out;
}

function cleanStored(raw: unknown): StoredFile {
  const out: StoredFile = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [wsId, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!entries || typeof entries !== 'object') continue;
    const wsOut: Record<string, StoredGrant> = {};
    for (const [pathKey, val] of Object.entries(entries as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const obj = val as Record<string, unknown>;
      const approvedHash = typeof obj.approvedHash === 'string' ? obj.approvedHash : '';
      if (!approvedHash) continue;
      try {
        const cleaned = cleanWebAppPermissions({
          read: obj.read as WebAccessScope,
          write: obj.write as WebAccessScope,
          origins: Array.isArray(obj.origins) ? (obj.origins as string[]) : [],
        });
        const deps = cleanDeps(obj.deps);
        if (hasAnyGrant(cleaned)) wsOut[pathKey] = { ...cleaned, approvedHash, ...(deps ? { deps } : {}) };
      } catch {
        // Ignore malformed legacy entries.
      }
    }
    if (Object.keys(wsOut).length > 0) out[wsId] = wsOut;
  }
  return out;
}
