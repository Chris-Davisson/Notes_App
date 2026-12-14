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
  it('limits desktop folder actions to directories in the active workspace', async () => {
    ws = await tempWorkspace({ 'local/With spaces/file.md': '', 'other/file.md': '' });
    const access = await Access.create({ registryFile: ws.abs('registry.json'), caseInsensitive: false });
    host = createWorkspaceHost(access, false, { historyRoot: ws.abs('history') });
    const { sessionId } = await host.open(ws.abs('local'));
    const open = (dir: string, target = 'files') => invoke('access:openFolder', dir, target, sessionId);
    await expect(open('With spaces/file.md')).rejects.toThrow(/folder/);
    await expect(open('../other', 'terminal')).rejects.toThrow(/escapes/);
    await expect(open('', 'invalid')).rejects.toThrow(/Unknown/);
    await host.open(ws.abs('other'));
    await expect(open('')).rejects.toThrow(/session has ended/);
  });

  it('keeps a linked task attached to the same Page column on rename and undo', async () => {
    const source = 'Planning #1.page';
    const renamed = 'Renamed %.page';
    const board = 'Boards/Project.md';
    const content = JSON.stringify({ nodes: [{ id: 'agenda', type: 'text', text: 'Discuss rollout', x: 10, y: 10, width: 240, height: 120 }], edges: [] });
    const original = '---\nkanban-plugin: board\n---\n\n## Next\n\nKeep this paragraph\n';
    ws = await tempWorkspace({ ['local/' + source]: content, ['local/' + board]: original, 'local/plain.md': '## Next', 'other/plain.md': 'Other' });
    const access = await Access.create({ registryFile: ws.abs('registry.json'), caseInsensitive: false });
    host = createWorkspaceHost(access, false, { historyRoot: ws.abs('history') });
    const { sessionId } = await host.open(ws.abs('local'));
    await host.history!.ready;
    const tasks = (path: string) => invoke('refs:tasks', path, sessionId);
    const disk = (path: string) => readFile(ws.abs('local/' + path), 'utf8');
    expect(await tasks(source)).toEqual({ boards: [board], tasks: [] });
    const read = await invoke('fs:readText', board, sessionId) as { content: { contentHash: string; mtimeMs: number } };
    const request = {
      source, board, title: 'Send proposal', anchor: { kind: 'node', id: 'agenda' }, lane: 0,
      version: { hash: read.content.contentHash, mtimeMs: read.content.mtimeMs },
    };
    expect(await invoke('ops:addTask', request, sessionId)).toMatchObject({ ok: true });
    const linked = await disk(board);
    expect(linked).toContain('Keep this paragraph');
    expect(await disk(source)).toBe(content);
    const task = { board, title: request.title, raw: '../Planning%20%231.page#node=agenda' };
    expect(await tasks(source)).toMatchObject({ tasks: [task] });
    expect(await invoke('ops:addTask', request, sessionId)).toMatchObject({ ok: false, reason: 'conflict' });
    const move = await invoke('ops:move', source, renamed, { rewriteReferences: true }) as { operation: { id: string } };
    expect(await tasks(renamed)).toMatchObject({ tasks: [{ ...task, raw: '../Renamed%20%25.page#node=agenda' }] });
    expect(await invoke('ops:undo', move.operation.id, false)).toEqual({ ok: true });
    expect(await disk(board)).toBe(linked);
    expect(await tasks(source)).toMatchObject({ tasks: [task] });
    await host.open(ws.abs('other'));
    expect(() => invoke('ops:addTask', request, sessionId)).toThrow(/session has ended/);
    await expect(tasks(source)).rejects.toThrow(/session has ended/);
  });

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

  it('keeps folder descendants in scanner and reference-index across folder moves, undo, and folder copies', async () => {
    ws = await tempWorkspace({
      'notes/a.md': '# A\n',
      'notes/sub/deep.md': 'See [a](../a.md)\n',
      'notes/node_modules/pkg.js': 'ignored\n',
      'top.md': 'See [a](notes/a.md)\n',
    });
    const access = await Access.create({ registryFile: join(ws.root, '..', `reg-folder-${process.pid}.json`), caseInsensitive: false });
    host = createWorkspaceHost(access, false, { historyRoot: join(ws.root, '..', `history-folder-${process.pid}`) });
    await host.open(ws.root);
    await host.history!.ready;
    const listed = async () => ((await invoke('scanner:getEntries')) as { path: string }[]).map((e) => e.path).sort();

    // Moving a non-empty folder (creating a new parent folder) keeps every descendant in the scanner.
    const move = (await invoke('ops:move', 'notes', 'archive/notes', { rewriteReferences: true })) as { ok: true; operation: { id: string } };
    expect(move.ok).toBe(true);
    expect(await listed()).toEqual(['archive', 'archive/notes', 'archive/notes/a.md', 'archive/notes/sub', 'archive/notes/sub/deep.md', 'top.md']);
    expect(((await invoke('refs:incoming', 'archive/notes/a.md')) as { source: string }[]).map((r) => r.source).sort()).toEqual([
      'archive/notes/sub/deep.md',
      'top.md',
    ]);

    // Undoing the folder move restores every descendant in the scanner and reference index.
    expect(await invoke('ops:undo', move.operation.id, false)).toEqual({ ok: true });
    expect(await listed()).toEqual(['archive', 'notes', 'notes/a.md', 'notes/sub', 'notes/sub/deep.md', 'top.md']);
    expect(((await invoke('refs:incoming', 'notes/a.md')) as { source: string }[]).map((r) => r.source).sort()).toEqual([
      'notes/sub/deep.md',
      'top.md',
    ]);

    // Copying a non-empty folder adds all non-ignored descendants to both scanner and reference index.
    expect(await invoke('fs:copy', 'notes', 'notes copy')).toMatchObject({ ok: true });
    expect(await listed()).toEqual([
      'archive',
      'notes',
      'notes copy',
      'notes copy/a.md',
      'notes copy/sub',
      'notes copy/sub/deep.md',
      'notes/a.md',
      'notes/sub',
      'notes/sub/deep.md',
      'top.md',
    ]);
    expect(((await invoke('refs:outgoing', 'notes copy/sub/deep.md')) as { target: string | null }[]).map((r) => r.target)).toEqual(['notes copy/a.md']);
  });

  it('keeps folder descendants in scanner and reference-index on a case-only folder rename', async () => {
    ws = await tempWorkspace({
      'Notes/a.md': '# A\n',
      'Notes/sub/deep.md': 'See [a](../a.md)\n',
      'top.md': 'See [a](Notes/a.md)\n',
    });
    const access = await Access.create({ registryFile: join(ws.root, '..', `reg-case-${process.pid}.json`), caseInsensitive: true });
    host = createWorkspaceHost(access, true, { historyRoot: join(ws.root, '..', `history-case-${process.pid}`) });
    await host.open(ws.root);
    await host.history!.ready;
    const listed = async () => ((await invoke('scanner:getEntries')) as { path: string }[]).map((e) => e.path).sort();

    const move = (await invoke('ops:move', 'Notes', 'notes', { rewriteReferences: false })) as { ok: true; operation: { id: string } };
    expect(move.ok).toBe(true);
    expect(await listed()).toEqual(['notes', 'notes/a.md', 'notes/sub', 'notes/sub/deep.md', 'top.md']);
    expect(((await invoke('refs:incoming', 'notes/a.md')) as { source: string }[]).map((r) => r.source).sort()).toEqual([
      'notes/sub/deep.md',
      'top.md',
    ]);
    expect(((await invoke('refs:outgoing', 'notes/sub/deep.md')) as { target: string | null }[]).map((r) => r.target)).toEqual(['notes/a.md']);

    expect(await invoke('ops:undo', move.operation.id, false)).toEqual({ ok: true });
    expect(await listed()).toEqual(['Notes', 'Notes/a.md', 'Notes/sub', 'Notes/sub/deep.md', 'top.md']);
    expect(((await invoke('refs:incoming', 'Notes/a.md')) as { source: string }[]).map((r) => r.source).sort()).toEqual([
      'Notes/sub/deep.md',
      'top.md',
    ]);
  });
});

describe('dropped files', () => {
  it('imports images beside the note, preserves collisions, and confines transfers to the active session', async () => {
    ws = await tempWorkspace({ 'local/Sub/image.svg': 'original', 'transfer.txt': 'sample', 'local/Sub/transfer.txt': 'keep', 'other/test.md': '' });
    const access = await Access.create({ registryFile: ws.abs('registry.json'), caseInsensitive: false });
    host = createWorkspaceHost(access, false, { historyRoot: ws.abs('history') });
    const { sessionId } = await host.open(ws.abs('local'));
    const drop = (source: unknown, dir = 'Sub') => invoke('fs:importDrop', dir, source, sessionId);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const source = { kind: 'url', url: 'data:image/svg+xml,' + encodeURIComponent(svg) };
    expect(await drop(source)).toEqual({ path: 'Sub/image 2.svg' });
    expect(await readFile(ws.abs('local/Sub/image.svg'), 'utf8')).toBe('original');
    expect(await readFile(ws.abs('local/Sub/image 2.svg'), 'utf8')).toBe(svg);
    const file = ws.abs('transfer.txt');
    const move = { kind: 'native', file, move: true };
    await expect(drop(move, '../other')).rejects.toThrow();
    await expect(drop(move, 'missing')).rejects.toThrow();
    expect(await readFile(file, 'utf8')).toBe('sample');
    expect(await drop(move)).toEqual({ path: 'Sub/transfer 2.txt' });
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(ws.abs('local/Sub/transfer 2.txt'), 'utf8')).toBe('sample');
    expect(await drop({ ...move, file: ws.abs('local/Sub/transfer.txt') }, '')).toEqual({ existing: true, path: 'Sub/transfer.txt' });
    expect(await readFile(ws.abs('local/Sub/transfer.txt'), 'utf8')).toBe('keep');
    await host.open(ws.abs('other'));
    expect(() => drop(source)).toThrow(/session has ended/);
  });
});
