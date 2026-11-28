import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './app-data';

/**
 * `appState:get` / `appState:set` (src/contracts/app.ts): small per-workspace UI
 * state, one JSON file per workspace id in app data.
 */
export class AppState {
  private readonly cache = new Map<string, Record<string, unknown>>();

  constructor(private readonly dir: string) {}

  private file(workspaceId: string): string {
    if (!/^[\w-]+$/.test(workspaceId)) throw new Error(`Invalid workspace id: ${workspaceId}`);
    return join(this.dir, `${workspaceId}.json`);
  }

  private async load(workspaceId: string): Promise<Record<string, unknown>> {
    let state = this.cache.get(workspaceId);
    if (!state) {
      state = await readJson<Record<string, unknown>>(this.file(workspaceId), {});
      this.cache.set(workspaceId, state);
    }
    return state;
  }

  async get(workspaceId: string, key: string): Promise<unknown> {
    return (await this.load(workspaceId))[key] ?? null;
  }

  async set(workspaceId: string, key: string, value: unknown): Promise<void> {
    const state = await this.load(workspaceId);
    state[key] = structuredClone(value);
    await writeJsonAtomic(this.file(workspaceId), state);
  }
}
