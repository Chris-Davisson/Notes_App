import { readFile, unlink, writeFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { tempWorkspace } from '../test-fixtures';
import { createSync } from '.';
import * as network from './network';
import { cloudWriter, type Folder, hash, marker } from './folder';
import { listen, newKey, parseCode, peer } from './network';
import { toWsPath } from '../../shared/workspace-path';

it('authenticates both peers and transfers only requested bytes over loopback', async () => {
  const path = toWsPath('Résumé + 📝.md');
  const bytes = Buffer.from([0, 255, 11]);
  const files = new Map([[path, hash(bytes)]]);
  const disk: Folder = {
    list: async () => files,
    confirmMissing: async () => {},
    read: async () => bytes,
    async apply(name, old, next, data) {
      expect([name, old, next, data]).toEqual([path, null, hash(bytes), bytes]);
    },
  };
  const key = newKey();
  const server = await listen(disk, '127.0.0.1', 0, key, () => {});
  try {
    const connect = (code: string) => peer(code, new AbortController().signal);
    await expect(connect(server.code.replace(key, newKey())).list()).rejects.toThrow();
    const remote = connect(server.code);
    expect(await remote.list()).toEqual(files);
    expect(await remote.read(path, hash(bytes))).toEqual(bytes);
    await remote.apply(path, null, hash(bytes), bytes);
    await expect(remote.read(toWsPath('.env'), hash(bytes))).rejects.toThrow();
  } finally {
    await server.close();
  }
});

it('rejects public addresses, hostnames, extra path components and invalid keys', () => {
  for (const name of ['8.8.8.8', 'example.com', '127.1', '127.0.0.1/path']) {
    expect(() => parseCode(`notes1:${name}:5555:${newKey()}`)).toThrow();
  }
  expect(() => parseCode('notes1:127.0.0.1:5555:password')).toThrow();
});

it('resumes the same invitation after a host restart, catches up offline changes and revokes it on disconnect', async () => {
  const ws = await tempWorkspace({ 'Main/Home.md': 'home', 'Peer/Mobile.md': 'mobile' });
  const address = '127.0.0.1';
  const interfaces = vi.spyOn(network, 'addresses').mockReturnValue([{
    address, family: 'IPv4', netmask: '255.0.0.0', cidr: address + '/8', internal: true, mac: '00:00:00:00:00:00',
  }]);
  let code = '';
  const open = (name: string) => createSync({
    root: ws.abs(name), file: ws.abs('profile/sync/' + name + '.json'),
    writer: cloudWriter(ws.abs(name), unlink), trash: unlink,
    copy: value => { code = value; }, changed() {},
  });
  let main = open('Main');
  let client = open('Peer');
  try {
    expect((await main.action({ kind: 'host', address })).error).toBeUndefined();
    await main.action({ kind: 'copyCode' });
    const invitation = code;
    expect(code).toMatch(/^notes1:/);
    expect(await readFile(ws.abs('Main/' + marker), 'utf8')).not.toContain(parseCode(code).key);
    expect((await client.action({ kind: 'pair', code })).error).toBeUndefined();
    expect(await readFile(ws.abs('Main/Mobile.md'), 'utf8')).toBe('mobile');
    await main.close();
    await writeFile(ws.abs('Peer/Mobile.md'), 'offline');
    await unlink(ws.abs('Main/Home.md'));
    expect((await client.action({ kind: 'now' })).error).toBeTruthy();
    await client.close();
    client = open('Peer');
    // Reopening while the host is down must not contact it or schedule a retry.
    expect((await client.restore()).error).toBeUndefined();
    main = open('Main');
    expect((await main.restore()).error).toBeUndefined();
    await main.action({ kind: 'copyCode' });
    expect(code).toBe(invitation);
    expect(await readFile(ws.abs('Main/Mobile.md'), 'utf8')).toBe('mobile');
    expect(await readFile(ws.abs('Peer/Home.md'), 'utf8')).toBe('home');
    expect((await client.action({ kind: 'now' })).error).toBeUndefined();
    expect(await readFile(ws.abs('Main/Mobile.md'), 'utf8')).toBe('offline');
    await expect(readFile(ws.abs('Peer/Home.md'))).rejects.toMatchObject({ code: 'ENOENT' });
    await main.action({ kind: 'disconnect' });
    expect((await client.action({ kind: 'now' })).error).toBeTruthy();
  } finally {
    await client.close();
    await main.close();
    interfaces.mockRestore();
    await ws.dispose();
  }
});

it('only answers the paired clone, finds a moved listener and stops answering on pause', async () => {
  const { locateMain } = await import('./discovery');
  const ws = await tempWorkspace({ 'Main/Home.md': 'home', 'Peer/Here.md': 'here' });
  const address = '127.0.0.1';
  const interfaces = vi.spyOn(network, 'addresses').mockReturnValue([{
    address, family: 'IPv4', netmask: '255.0.0.0', cidr: address + '/8', internal: true, mac: '00:00:00:00:00:00',
  }]);
  let code = '';
  const open = (name: string) => createSync({
    root: ws.abs(name), file: ws.abs('profile/sync/' + name + '.json'),
    writer: cloudWriter(ws.abs(name), unlink), trash: unlink,
    copy: value => { code = value; }, changed() {},
  });
  let main = open('Main');
  const client = open('Peer');
  const signal = new AbortController().signal;
  try {
    expect(await main.action({ kind: 'host', address })).toMatchObject({ listening: true, discovery: true });
    await main.action({ kind: 'copyCode' });
    const original = code;
    const stale = code.replace(/:\d+:/, ':1:');
    expect(await locateMain(stale, signal)).toBe(code);
    expect(main.status().last).toBeUndefined();
    const unrelated = stale.replace(parseCode(code).key, newKey());
    expect(await locateMain(unrelated, signal)).toBe(unrelated);
    expect((await client.action({ kind: 'pair', code })).error).toBeUndefined();
    interfaces.mockReturnValueOnce([]);
    expect(main.status().error).toMatch(/address is unavailable/);
    expect(await main.action({ kind: 'pause' })).toMatchObject({ mode: 'host', listening: false, discovery: false });
    await main.close();
    main = open('Main');
    expect(await main.restore()).toMatchObject({ mode: 'host', listening: false });
    expect(await locateMain(stale, signal)).toBe(stale);
    await expect(peer(code, signal).list()).rejects.toThrow();
    await writeFile(ws.abs('Peer/Here.md'), 'local');
    await writeFile(ws.abs('Main/Home.md'), 'remote');
    expect(await main.action({ kind: 'listen', address })).toMatchObject({ listening: true });
    await main.action({ kind: 'copyCode' });
    expect(code).toBe(original);
    expect((await client.action({ kind: 'pull' })).changes).toEqual({ pulled: 1, pushed: 0, conflicts: [] });
    expect(await readFile(ws.abs('Peer/Home.md'), 'utf8')).toBe('remote');
    expect(await readFile(ws.abs('Main/Here.md'), 'utf8')).toBe('here');
    await writeFile(ws.abs('Main/Home.md'), 'newer');
    expect((await client.action({ kind: 'push' })).changes).toEqual({ pulled: 0, pushed: 1, conflicts: [] });
    expect(await readFile(ws.abs('Main/Here.md'), 'utf8')).toBe('local');
    expect(await readFile(ws.abs('Peer/Home.md'), 'utf8')).toBe('remote');
  } finally {
    await client.close();
    await main.close();
    interfaces.mockRestore();
    await ws.dispose();
  }
});
