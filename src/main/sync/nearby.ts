import { createECDH, createHash, hkdfSync } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, request } from 'node:https';
import type { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import type { NearbyDevice, NearbyStatus } from '../../contracts/sync';
import { behavior } from '../../shared/config';
import { isSafeFileName } from '../../shared/workspace-path';
import { addresses, body, sameNetwork, tls } from './network';

const group = '239.255.79.83';
const port = 47683;
const protocol = 'notes-nearby-1';
const timeout = behavior('syncTimeoutMs');
const maxFile = behavior('syncFileLimitBytes');
const maxText = behavior('textSizeLimitBytes');
interface Peer extends NearbyDevice { host: string; port: number }
export interface Offer { kind: 'file' | 'text'; name: string; size: number }
interface Options {
  name: string;
  changed(status: NearbyStatus): void;
  accept(sender: NearbyDevice, offer: Offer): Promise<((bytes: Buffer) => Promise<void>) | null>;
}

function device(id: string, name: string): NearbyDevice {
  const fingerprint = createHash('sha256').update(id).digest('hex').slice(0, 12).toUpperCase();
  return { id, name, fingerprint };
}

function displayName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 100 && !/[\p{C}]/u.test(name);
}

function valid(offer: Offer) {
  return Number.isSafeInteger(offer.size) && offer.size >= 0 &&
    ((offer.kind === 'file' && displayName(offer.name) && isSafeFileName(offer.name) && !offer.name.startsWith('.') && offer.size <= maxFile) ||
      (offer.kind === 'text' && offer.name === '' && offer.size <= maxText));
}

/** One ephemeral identity per discovery session. A discovery packet contains
 * no text, filenames, workspace identifiers or workspace pairing secrets. */
export async function startNearby(options: Options, interfaces = addresses().map(a => a.address)) {
  if (!interfaces.length) throw new Error('Join a private IPv4 network and try again.');
  const exchange = createECDH('prime256v1');
  const self = device(exchange.generateKeys('base64url', 'compressed'), displayName(options.name) ? options.name : 'Notes App');
  const peers = new Map<string, Peer>();
  const senders = new WeakMap<TLSSocket, Peer>();
  const sockets = new Set<Duplex>();
  const abort = new AbortController();
  const udp = createSocket({ type: 'udp4', reuseAddr: true });
  let receiving = false;
  let error: string | undefined;
  const status = (): NearbyStatus => ({
    enabled: true, self, error, devices: [...peers.values()].map(({ id, name, fingerprint }) => ({ id, name, fingerprint })),
  });
  const changed = () => { if (!abort.signal.aborted) options.changed(status()); };
  function key(id: string) {
    const secret = exchange.computeSecret(Buffer.from(id, 'base64url'));
    return Buffer.from(hkdfSync('sha256', secret, protocol, [self.id, id].sort().join('/'), 32));
  }
  const server = createServer({
    ...tls, handshakeTimeout: timeout, requestTimeout: timeout,
    pskCallback(socket, id) {
      const peer = peers.get(id);
      if (!peer || peer.host !== socket.remoteAddress || !sameNetwork(socket.localAddress ?? '', peer.host)) return null;
      try {
        const psk = key(id);
        senders.set(socket, peer);
        return psk;
      } catch { return null; }
    },
  }, (_, res) => { res.writeHead(400).end(); });
  server.maxConnections = 6;
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  // The sender waits for 100 Continue. Declines never transfer the payload.
  server.on('checkContinue', async (req, res) => {
    const sender = senders.get(req.socket as TLSSocket);
    if (!sender || receiving || req.method !== 'POST' || req.url !== '/item') {
      res.writeHead(403).end();
      return;
    }
    receiving = true;
    try {
      const header = req.headers['x-notes-offer'];
      if (typeof header !== 'string') throw new Error();
      const item: Offer = JSON.parse(Buffer.from(header, 'base64url').toString());
      if (!valid(item) || req.headers['content-length'] !== String(item.size)) throw new Error();
      const receive = await options.accept(sender, item);
      if (!receive || abort.signal.aborted || req.destroyed) {
        res.writeHead(403).end();
        return;
      }
      res.writeContinue();
      const bytes = await body(req, item.size);
      if (bytes.length !== item.size || abort.signal.aborted) throw new Error();
      await receive(bytes);
      res.writeHead(204).end();
    } catch {
      res.writeHead(409).end();
    } finally { receiving = false; }
  });
  const joined: string[] = [];
  function announce(kind: 'find' | 'present' | 'leave', target?: string) {
    const address = server.address();
    if (!address || typeof address === 'string') return;
    const packet = Buffer.from(JSON.stringify({ protocol, kind, target, id: self.id, name: self.name, port: address.port }));
    for (const host of joined) {
      try {
        udp.setMulticastInterface(host);
        udp.send(packet, port, group);
      } catch { error = 'Network changed. Turn Nearby off and on to reconnect.'; }
    }
  }
  udp.on('message', (packet, sender) => {
    if (packet.length > 1024 || !joined.some(host => sameNetwork(host, sender.address))) return;
    let data;
    try { data = JSON.parse(packet.toString()); } catch { return; }
    if (data?.protocol !== protocol || data.id === self.id || typeof data.id !== 'string' || !/^[\w-]{44}$/.test(data.id) ||
        !displayName(data.name) || !Number.isInteger(data.port) || data.port < 1024 || data.port > 65535) return;
    if (data.kind === 'leave') {
      if (peers.get(data.id)?.host === sender.address && peers.delete(data.id)) changed();
      return;
    }
    if (data.kind !== 'find' && !(data.kind === 'present' && data.target === self.id)) return;
    if (peers.size >= 64 && !peers.has(data.id)) return;
    const known = peers.get(data.id);
    if (known && known.host === sender.address && known.port === data.port && known.name === data.name) {
      if (data.kind === 'find') announce('present', data.id);
      return;
    }
    peers.set(data.id, { ...device(data.id, data.name), host: sender.address, port: data.port });
    if (data.kind === 'find') announce('present', data.id);
    changed();
  });
  function close() {
    if (abort.signal.aborted) return;
    announce('leave');
    abort.abort();
    for (const socket of sockets) socket.destroy();
    server.close();
    udp.close();
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, interfaces.length === 1 ? interfaces[0] : '0.0.0.0', resolve);
    });
    await new Promise<void>((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(port, '0.0.0.0', resolve);
    });
    udp.on('error', () => { error = 'Nearby discovery failed. Check local network access.'; changed(); });
    udp.setMulticastTTL(1);
    for (const address of interfaces) {
      try { udp.addMembership(group, address); joined.push(address); } catch { /* Another adapter may still work. */ }
    }
    if (!joined.length) throw new Error('Could not join local discovery. Check network permissions.');
    announce('find');
  } catch (cause) {
    close();
    throw cause;
  }
  return {
    status, close,
    networkChanged: () => addresses().map(a => a.address).join() !== interfaces.join(),
    refresh() { peers.clear(); announce('find'); changed(); },
    async send(id: string, offer: Offer, bytes: Buffer, confirm: (device: NearbyDevice) => Promise<boolean>) {
      const peer = peers.get(id);
      if (!peer || !joined.some(host => sameNetwork(host, peer.host))) throw new Error('Device unavailable. Refresh Nearby.');
      if (!valid(offer) || offer.size !== bytes.length) throw new Error('Check the file name or transfer size.');
      if (!await confirm(peer)) return false;
      const psk = key(peer.id);
      const config = {
        ...tls, agent: false, host: peer.host, port: peer.port, path: '/item', method: 'POST',
        rejectUnauthorized: false, pskCallback: () => ({ identity: self.id, psk }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(timeout * 3)]),
        headers: { Expect: '100-continue', 'Content-Length': bytes.length, 'x-notes-offer': Buffer.from(JSON.stringify(offer)).toString('base64url') },
      };
      return new Promise<boolean>((resolve, reject) => {
        const req = request(config, res => {
          res.resume();
          if (res.statusCode === 204) resolve(true);
          else reject(new Error(res.statusCode === 403 ? 'Transfer declined or device busy.' : 'The receiver could not save this item.'));
        });
        req.once('error', () => reject(new Error('Transfer interrupted. Refresh Nearby and try again.')));
        req.once('continue', () => req.end(bytes));
        req.flushHeaders();
      });
    },
  };
}
