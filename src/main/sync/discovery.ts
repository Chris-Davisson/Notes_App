import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { behavior } from '../../shared/config';
import { addresses, invitation, sameNetwork } from './network';

const group = '239.255.79.84';
const port = 47684;

// Only the paired host can recognize the probe. Bind the proof to both the
// fresh challenge and endpoint so another machine can't redirect a reply.
function proof(key: string, message: string) {
  return createHmac('sha256', Buffer.from(key, 'base64url')).update('notes-sync-discovery-v1/' + message).digest();
}

function matches(packet: Buffer, key: string, message: string) {
  return packet.length === 32 && timingSafeEqual(packet, proof(key, message));
}

export async function answerProbes(host: string, service: number, key: string) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('message', (packet, sender) => {
    if (packet.length !== 48 || !sameNetwork(host, sender.address)) return;
    const nonce = packet.subarray(0, 16).toString('hex');
    if (!matches(packet.subarray(16), key, `find/${nonce}/${sender.address}/${sender.port}`)) return;
    const response = Buffer.alloc(34);
    response.writeUInt16BE(service);
    proof(key, `here/${nonce}/${host}/${service}`).copy(response, 2);
    socket.send(response, sender.port, sender.address, () => {});
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(port, '0.0.0.0', () => {
        socket.off('error', reject);
        resolve();
      });
    });
    socket.addMembership(group, host);
    return socket;
  } catch {
    socket.close();
    // Direct TLS connections still work on networks that block multicast.
    return undefined;
  }
}

/** One probe per private interface per user action. No background discovery. */
export async function locateMain(code: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { host, key } = invitation(code);
  const interfaces = host === '127.0.0.1' ? [host] : addresses().map(item => item.address);
  if (!interfaces.length) throw new Error('Join the same local network as the main computer.');
  const sockets = interfaces.map(() => createSocket('udp4'));
  const nonce = randomBytes(16);
  const id = nonce.toString('hex');
  return new Promise<string>((resolve, reject) => {
    let done = false;
    const abort = () => finish();
    const timeout = setTimeout(() => finish(), behavior('syncDiscoveryMs'));
    function finish(found = code) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      for (const socket of sockets) socket.close();
      if (signal.aborted) reject(signal.reason);
      else resolve(found);
    }
    signal.addEventListener('abort', abort, { once: true });
    sockets.forEach((socket, i) => {
      const local = interfaces[i]!;
      socket.on('error', () => { /* Try other adapters, then the saved address. */ });
      socket.on('message', (packet, sender) => {
        if (packet.length !== 34 || sender.port !== port || !sameNetwork(local, sender.address)) return;
        const service = packet.readUInt16BE();
        if (service && matches(packet.subarray(2), key, `here/${id}/${sender.address}/${service}`)) {
          finish(`notes1:${sender.address}:${service}:${key}`);
        }
      });
      socket.bind(0, local, () => {
        if (done) return;
        try {
          socket.setMulticastTTL(1);
          socket.setMulticastInterface(local);
          const mac = proof(key, `find/${id}/${local}/${socket.address().port}`);
          socket.send(Buffer.concat([nonce, mac]), port, group);
        } catch { /* The adapter may have disappeared while binding. */ }
      });
    });
  });
}
