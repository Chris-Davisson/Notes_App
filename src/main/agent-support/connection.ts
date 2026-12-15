import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { MAX_REQUEST_BYTES, TIMEOUT_MS, type ToolName, tools } from './tools';

export class ToolError extends Error {}

/** A single authenticated request per local connection. Never expose generic Electron IPC. */
export async function listen(file: string, run: (name: ToolName, args: unknown) => Promise<unknown>) {
  const token = randomBytes(32).toString('hex');
  // Keep the path below Darwin's socket length limit, even with a long home directory.
  const dir = process.platform === 'win32' ? null : await mkdtemp('/tmp/notes-app-');
  const endpoint = dir ? join(dir, 'mcp.sock') : String.raw`\\.\pipe\notes-app-${randomUUID()}`;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy());
    const chunks: Buffer[] = [];
    socket.on('data', async (chunk: Buffer) => {
      if (socket.bytesRead > MAX_REQUEST_BYTES) return socket.destroy();
      chunks.push(chunk);
      if (!chunk.includes(10)) return;
      socket.pause();
      try {
        const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (request?.token !== token || typeof request.name !== 'string' || !Object.hasOwn(tools, request.name)) {
          throw new ToolError('Unauthorized or unknown tool.');
        }
        const result = await run(request.name, request.args);
        socket.end(JSON.stringify({ result }));
      } catch (error) {
        socket.end(JSON.stringify({ error: error instanceof ToolError ? error.message : 'Request failed.' }));
      }
    });
  });
  server.maxConnections = 12;
  const temp = file + '.' + randomUUID();
  async function stop() {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (dir) await rm(dir, { recursive: true, force: true });
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(endpoint, resolve);
    });
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(temp, JSON.stringify({ endpoint, token }), { flag: 'wx', mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    await stop();
    await rm(temp, { force: true });
    throw error;
  }
  return async () => {
    await stop();
    await rm(file, { force: true });
  };
}
