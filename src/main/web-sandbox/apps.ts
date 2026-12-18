import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { WsPath } from '../../contracts/paths';
import type { WebAccessScope, WebAppPermissions, WebAppState } from '../../contracts/web-sandbox';
import { wsPathKey } from '../../shared/workspace-path';
import { readJson, writeJsonAtomic } from '../app-data';

const ALLOWED_SCOPES = new Set<WebAccessScope>(['none', 'folder', 'workspace']);
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const MAX_ORIGINS = 32;

interface StoredGrant extends WebAppPermissions {
  approvedHash: string;
}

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
    data[workspaceId] ??= {};
    data[workspaceId]![pk] = { ...cleaned, approvedHash: hash };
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
   * Called after an in-app write (`source === 'self'`) to a file. Keeps active,
   * unpaused grants smooth during in-app editing without unpausing an externally
   * modified file.
   */
  async onSelfSaved(workspaceId: string, path: WsPath, absolutePath: string): Promise<void> {
    const data = await this.load();
    const pk = this.pathKey(path);
    const grant = data[workspaceId]?.[pk];
    if (!grant) return;
    if (this.pausedKeys.has(this.compoundKey(workspaceId, path))) return;
    const hash = await sha256File(absolutePath);
    if (!hash || hash === grant.approvedHash) return;
    grant.approvedHash = hash;
    await this.persist(data);
  }

  /**
   * Called after an external change (`source === 'external'`). Returns the new
   * paused `WebAppState` if an active grant was invalidated by the external edit.
   */
  async onExternalChanged(workspaceId: string, path: WsPath, absolutePath: string): Promise<WebAppState | null> {
    const data = await this.load();
    const pk = this.pathKey(path);
    const grant = data[workspaceId]?.[pk];
    if (!grant || !hasAnyGrant(grant)) return null;
    const hash = await sha256File(absolutePath);
    if (hash === null || hash === grant.approvedHash) return null;
    this.pausedKeys.add(this.compoundKey(workspaceId, path));
    return { read: grant.read, write: grant.write, origins: [...grant.origins], hasGrant: true, paused: true };
  }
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
        if (hasAnyGrant(cleaned)) wsOut[pathKey] = { ...cleaned, approvedHash };
      } catch {
        // Ignore malformed legacy entries.
      }
    }
    if (Object.keys(wsOut).length > 0) out[wsId] = wsOut;
  }
  return out;
}
