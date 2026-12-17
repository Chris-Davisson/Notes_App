import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { Access } from '../access';
import { registerNearby } from './nearby-ipc';
import * as discovery from './nearby';
import { tempWorkspace } from '../test-fixtures';
import { until } from '../test-fixtures';
import { startNearby, type Offer } from './nearby';

it('discovers two independent sessions, sends text and a file both ways, honors declines and refreshes', async () => {
  const received: [string, string, Buffer][] = [];
  let decline = false;
  const open = (name: string) => startNearby({
    name, changed() {},
    async accept(sender, item) {
      if (decline) return null;
      return async bytes => { received.push([sender.name, item.name, bytes]); };
    },
  }, ['127.0.0.1']);
  const left = await open('First');
  const right = await open('Second');
  try {
    const a = await until(() => right.status().devices[0]);
    const b = await until(() => left.status().devices[0]);
    expect(a.name).toBe('First');
    expect(b.name).toBe('Second');
    expect(a.fingerprint).toBe(left.status().self?.fingerprint);
    const text = Buffer.from('Hello 👋');
    const bytes = Buffer.from([255, 0, 42, 0]);
    const file: Offer = { kind: 'file', name: 'A file.png', size: bytes.length };
    await left.send(b.id, { kind: 'text', name: '', size: text.length }, text, async () => true);
    await right.send(a.id, file, bytes, async () => true);
    expect(await left.send(b.id, file, bytes, async () => false)).toBe(false);
    decline = true;
    await expect(right.send(a.id, file, bytes, async () => true)).rejects.toThrow(/declined/);
    await expect(right.send(a.id, { ...file, name: '../bad' }, bytes, async () => true)).rejects.toThrow();
    expect(received).toEqual([['First', '', text], ['Second', 'A file.png', bytes]]);
    left.refresh();
    expect((await until(() => left.status().devices[0])).id).toBe(b.id);
  } finally {
    left.close();
    right.close();
  }
});

const fixtures = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  copy: vi.fn(), save: vi.fn(), confirm: vi.fn(),
}));
vi.mock('../ipc', () => ({
  emit() {},
  handle(channel: string, callback: (...args: unknown[]) => Promise<unknown>) {
    fixtures.handlers.set(channel, callback);
  },
}));
vi.mock('electron', () => ({
  app: { getPath: () => '/unused' },
  BrowserWindow: { getAllWindows: () => [{}], getFocusedWindow: () => ({}) },
  clipboard: { writeText: fixtures.copy },
  dialog: { showMessageBox: fixtures.confirm, showSaveDialog: fixtures.save, showErrorBox: vi.fn() },
}));

it('routes approved items through native dialogs, protects existing files and never sends from a retired session', async () => {
  const ws = await tempWorkspace({ 'Work/Note.md': 'my note', 'Keep.md': 'original' });
  const access = await Access.create({ registryFile: ws.abs('profile/grants.json'), caseInsensitive: false });
  const { sessionId } = await access.open(ws.abs('Work'));
  const service = registerNearby(access, ws.abs('profile'));
  const start = discovery.startNearby;
  const stub = vi.spyOn(discovery, 'startNearby').mockImplementation(options => start(options, ['127.0.0.1']));
  const received: Buffer[] = [];
  const peer = await start({
    changed() {}, name: 'Receiver',
    async accept() { return async bytes => { received.push(bytes); }; },
  }, ['127.0.0.1']);
  const invoke = (action: string, ...args: unknown[]) => fixtures.handlers.get('nearby:' + action)!(...args);
  try {
    fixtures.confirm.mockResolvedValue({ response: 1 });
    await invoke('discover', true);
    const recipient = await until(() => peer.status().devices[0]);
    const id = peer.status().self!.id;
    await expect(invoke('send', 'retired', id, { kind: 'file', path: 'Note.md' })).rejects.toThrow(/changed/);
    await expect(invoke('send', sessionId, id, { kind: 'file', path: '../Keep.md' })).rejects.toThrow();
    expect(await invoke('send', sessionId, id, { kind: 'file', path: 'Note.md' })).toBe(true);
    expect(received).toEqual([Buffer.from('my note')]);
    const bytes = Buffer.from('message');
    const send = (kind: Offer['kind']) => peer.send(recipient.id,
      { kind, name: kind === 'file' ? 'incoming.txt' : '', size: bytes.length }, bytes, async () => true);
    fixtures.confirm.mockResolvedValueOnce({ response: 0 });
    await expect(send('text')).rejects.toThrow(/declined/);
    expect(fixtures.copy).not.toHaveBeenCalled();
    await send('text');
    expect(fixtures.copy).toHaveBeenCalledWith('message');
    fixtures.save.mockResolvedValueOnce({ filePath: ws.abs('Keep.md') });
    await expect(send('file')).rejects.toThrow(/save/);
    expect(await readFile(ws.abs('Keep.md'), 'utf8')).toBe('original');
    fixtures.save.mockResolvedValueOnce({ filePath: ws.abs('New.txt') });
    await send('file');
    expect(await readFile(ws.abs('New.txt'), 'utf8')).toBe('message');
    expect(await invoke('discover', false)).toMatchObject({ enabled: false });
  } finally {
    stub.mockRestore();
    peer.close();
    service.close();
    await ws.dispose();
  }
});
