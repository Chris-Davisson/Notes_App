import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../contracts/paths';
import type { FileChange } from '../contracts/watcher';

const { handlers, sent } = vi.hoisted(() => ({ handlers: new Map<string, (...a: unknown[]) => unknown>(), sent: [] as [string, unknown[]][] }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...a: unknown[]) => unknown) => handlers.set(channel, fn), on: () => {}, removeListener: () => {} },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {},
  shell: { trashItem: (p: string) => rm(p, { recursive: true }) },
}));

const { setIpcWindow } = await import('./ipc');
const { Access } = await import('./access');
const { AppState } = await import('./app-state');
const { createWorkspaceHost, registerAccessHandlers } = await import('./workspace');
const { tempWorkspace, until } = await import('./test-fixtures');

setIpcWindow({ isDestroyed: () => false, webContents: { id: 1, send: (channel: string, ...payload: unknown[]) => sent.push([channel, payload]) } } as never);
const event = { sender: { id: 1 }, senderFrame: { parent: null } };
const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args) as Promise<never>;

let ws: Awaited<ReturnType<typeof tempWorkspace>>;
let host: ReturnType<typeof createWorkspaceHost>;
afterEach(async () => {
  await host?.close();
  await ws?.dispose();
});

describe('workspace wiring', () => {
  it('keeps the previous session on a failed open and rejects late buffer and history requests after switching', async () => {
    ws = await tempWorkspace({ 'a/Plan.md': 'Alpha', 'b/Plan.md': 'Bravo' });
    const access = await Access.create({ registryFile: ws.abs('registry.json'), caseInsensitive: false });
    host = createWorkspaceHost(access, false, { historyRoot: ws.abs('history') });
    const alpha = await host.open(ws.abs('a'));
    await host.history!.ready;
    await expect(host.open(ws.abs('missing'))).rejects.toThrow();
    expect(access.workspace).toEqual(alpha);
    await invoke('history:recordLocalUnsaved', 'Plan.md', 'Alpha draft', alpha.sessionId);
    const bravo = await host.open(ws.abs('b'));
    await host.history!.ready;
    const file = await readFile(ws.abs('b/Plan.md'), 'utf8');
    expect(() => invoke('history:recordLocalUnsaved', 'Plan.md', 'stale draft', alpha.sessionId)).toThrow(/session has ended/);
    expect(() => invoke('fs:writeText', { path: 'Plan.md', text: 'stale write' }, alpha.sessionId)).toThrow(/session has ended/);
    await expect(invoke('fs:readText', 'Plan.md', alpha.sessionId)).rejects.toThrow(/session has ended/);
    expect(await invoke('fs:readText', 'Plan.md', bravo.sessionId)).toMatchObject({ content: { text: file } });
    expect(await invoke('history:list', 'Plan.md')).toEqual([expect.objectContaining({ source: 'initial' })]);
    const again = await host.open(ws.abs('a'));
    expect(again.id).toBe(alpha.id);
    expect(again.sessionId).not.toBe(alpha.sessionId);
    expect((await invoke('history:list', 'Plan.md') as { source: string }[])[0]?.source).toBe('local-unsaved');
  });

  it('opens a workspace, lists it, writes through write-path, and reports only external changes', async () => {
    sent.length = 0;
    ws = await tempWorkspace({ 'notes/a.md': 'alpha\r\n', 'node_modules/x.js': 'x' });
    const access = await Access.create({ registryFile: join(ws.root, '..', `reg-${process.pid}.json`), caseInsensitive: false });
    const historyRoot = join(ws.root, '..', `history-${process.pid}`);
    host = createWorkspaceHost(access, false, { historyRoot });
    registerAccessHandlers(access, host, new AppState(join(ws.root, '..', `state-${process.pid}`)), ws.root);

    const info = (await invoke('access:openLastWorkspace')) as { id: string; sessionId: string };
    expect(sent.find(([c]) => c === 'access:workspaceChanged')?.[1]).toEqual([info]);
    const entries = (await invoke('scanner:getEntries')) as { path: string }[];
    expect(entries.map((e) => e.path).sort()).toEqual(['notes', 'notes/a.md']);

    const read = (await invoke('fs:readText', 'notes/a.md')) as { ok: true; content: { mtimeMs: number; eol: string } };
    expect(read.content.eol).toBe('crlf');
    const write = (await invoke('fs:writeText', { path: 'notes/a.md', text: 'mine\r\n', bom: false, expectedMtimeMs: read.content.mtimeMs }, info.sessionId)) as { ok: boolean };
    expect(write.ok).toBe(true);
    expect(await readFile(ws.abs('notes/a.md'), 'utf8')).toBe('mine\r\n');

    await writeFile(ws.abs('agent.md'), 'from an agent');
    const external = () =>
      sent.filter(([c]) => c === 'watcher:externalChanges').flatMap(([, [changes]]) => changes as FileChange[]);
    await until(() => external().find((c) => c.type !== 'delete' && c.stat.path === ('agent.md' as WsPath)));
    expect(external().filter((c) => c.type !== 'delete' && c.stat.path === 'notes/a.md')).toEqual([]);
    expect(((await invoke('scanner:getEntries')) as { path: string }[]).map((e) => e.path)).toContain('agent.md');

    await invoke('appState:set', info.id, 'k', { v: 1 });
    expect(await invoke('appState:get', info.id, 'k')).toEqual({ v: 1 });

    // History: the scan seeded a baseline, the app write and the agent's file were recorded.
    await host.history!.ready;
    const agentVersions = async () => ((await invoke('history:list', 'agent.md')) as { source: string }[]).map((e) => e.source);
    for (let i = 0; i < 100 && (await agentVersions()).length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(await agentVersions()).toEqual(['external']);
    const sources = ((await invoke('history:list', 'notes/a.md')) as { source: string }[]).map((e) => e.source);
    expect(sources).toEqual(['app', 'initial']);
    expect(sent.some(([c, [path]]) => c === 'history:changed' && path === 'notes/a.md')).toBe(true);

    // Operations: a move through ops:move carries history and can be undone.
    const moved = (await invoke('ops:move', 'notes/a.md', 'notes/b.md')) as { ok: true; operation: { id: string } };
    expect(moved.ok).toBe(true);
    expect(((await invoke('history:list', 'notes/b.md')) as unknown[]).length).toBe(2);
    expect(await invoke('ops:undo', moved.operation.id, false)).toEqual({ ok: true });
    expect(await readFile(ws.abs('notes/a.md'), 'utf8')).toBe('mine\r\n');
  });
});
