import { randomBytes } from 'node:crypto';
import { createServer, request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { isIPv4 } from 'node:net';
import type { Duplex } from 'node:stream';
import { networkInterfaces } from 'node:os';
import ipaddr from 'ipaddr.js';
import { behavior } from '../../shared/config';
import { checkedPath, manifest, revision, type Folder } from './folder';

const cipher = 'ECDHE-PSK-CHACHA20-POLY1305';
export const tls = { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: cipher } as const;
const identity = 'notes-sync-v1';
const timeout = behavior('syncTimeoutMs');
const limit = behavior('syncFileLimitBytes');

export function addresses() {
  return Object.values(networkInterfaces()).flatMap(items => (items ?? []).filter(item =>
    item.family === 'IPv4' && !item.internal && ipaddr.IPv4.parse(item.address).range() === 'private'));
}

export function sameNetwork(local: string, other: string) {
  if (local === '127.0.0.1') return other === local;
  if (!isIPv4(other) || ipaddr.IPv4.parse(other).range() !== 'private') return false;
  const address = addresses().find(item => item.address === local);
  const prefix = address && ipaddr.IPv4.parse(address.netmask).prefixLengthFromSubnetMask();
  return !!prefix && ipaddr.IPv4.parse(other).match(ipaddr.IPv4.parse(local), prefix);
}

export function newKey() {
  return randomBytes(32).toString('base64url');
}

export function invitation(code: string) {
  const match = /^notes1:([\d.]+):(\d{1,5}):([A-Za-z0-9_-]{43})$/.exec(code.trim());
  if (!match || !isIPv4(match[1]!) || !Number(match[2]) || Number(match[2]) > 65535 ||
    Buffer.from(match[3]!, 'base64url').toString('base64url') !== match[3]) throw new Error('Paste the complete pairing code from the main computer.');
  const host = match[1]!;
  if (host !== '127.0.0.1' && ipaddr.IPv4.parse(host).range() !== 'private') throw new Error('Choose a private network address.');
  return { host, port: Number(match[2]), key: match[3]! };
}

export function parseCode(code: string) {
  const parsed = invitation(code);
  if (parsed.host !== '127.0.0.1' && !addresses().some(item => sameNetwork(item.address, parsed.host))) {
    throw new Error('Join the same local network as the main computer.');
  }
  return parsed;
}

export async function body(message: IncomingMessage, max = limit) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message) {
    size += chunk.length;
    if (size > max) throw new Error('Sync transfer too large.');
    chunks.push(chunk);
  }
  if (!message.complete) throw new Error('Incomplete sync transfer.');
  return Buffer.concat(chunks);
}

export async function listen(folder: Folder, host: string, port: number, key: string, activity: () => void, name = 'Notes') {
  const sockets = new Set<Duplex>();
  const pending = new Set<Promise<void>>();
  const server = createServer({
    ...tls, handshakeTimeout: timeout, requestTimeout: timeout,
    pskCallback: (socket, name) => name === identity && sameNetwork(host, socket.remoteAddress ?? '') ? Buffer.from(key, 'base64url') : null,
  }, (req, res) => {
    const serve = async () => {
      if (req.method !== 'POST' || req.url !== '/sync' || !sameNetwork(host, req.socket.remoteAddress ?? '')) throw new Error();
      const header = req.headers['x-notes-sync'];
      if (typeof header !== 'string') throw new Error();
      const action = JSON.parse(Buffer.from(header, 'base64url').toString());
      const bytes = await body(req);
      if (action.op === 'name') {
        res.end(name);
      } else if (action.op === 'list') {
        res.end(JSON.stringify([...(await folder.list())]));
      } else if (action.op === 'missing') {
        await folder.confirmMissing(checkedPath(action.path));
        res.end();
      } else if (action.op === 'read') {
        res.end(await folder.read(checkedPath(action.path), revision(action.expected)));
      } else if (action.op === 'apply') {
        await folder.apply(checkedPath(action.path), action.expected, action.next, bytes);
        res.end();
      } else throw new Error();
      activity();
    };
    const task = serve().catch(() => { res.writeHead(409).end(); });
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });
  server.maxConnections = 8;
  server.setTimeout(timeout);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to start network sync.');
  return {
    port: address.port,
    code: `notes1:${host}:${address.port}:${key}`,
    async close() {
      server.close();
      for (const socket of sockets) socket.destroy();
      await Promise.allSettled([...pending]);
    },
  };
}

export function peer(code: string, signal: AbortSignal): Folder & { name(): Promise<string> } {
  function call(action: object, bytes?: Buffer) {
    const { host, port, key } = parseCode(code);
    return new Promise<Buffer>((resolve, reject) => {
      const options = {
        ...tls, host, port, method: 'POST', path: '/sync', agent: false, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        // Authentication is exclusively by the invitation's 256-bit PSK.
        // No certificate-based suites are enabled.
        rejectUnauthorized: false,
        pskCallback: () => ({ psk: Buffer.from(key, 'base64url'), identity }),
        headers: { 'x-notes-sync': Buffer.from(JSON.stringify(action)).toString('base64url') },
      };
      const req = request(options, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('The main computer could not finish sync. Check for file changes and retry.'));
        } else void body(res).then(resolve, reject);
      });
      req.setTimeout(timeout, () => req.destroy());
      req.on('error', () => reject(new Error('Cannot reach the main computer. Check the pairing code and make sure the main workspace is listening on the same network.')));
      req.end(bytes);
    });
  }
  return {
    name: async () => (await call({ op: 'name' })).toString(),
    list: async () => manifest(JSON.parse((await call({ op: 'list' })).toString())),
    async confirmMissing(path) {
      await call({ op: 'missing', path });
    },
    read: (path, expected) => call({ op: 'read', path, expected }),
    async apply(path, expected, next, bytes) {
      await call({ op: 'apply', path, expected, next }, bytes);
    },
  };
}
