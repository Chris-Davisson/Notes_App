/** Bundled separately. The client launches this file with Node, outside Electron. */
import { readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MAX_REQUEST_BYTES, TIMEOUT_MS, tools } from './tools';

const server = new McpServer({ name: 'notes_app', version: '2.0.0' });

async function call(name: string, args: unknown): Promise<string> {
  const { endpoint, token } = JSON.parse(await readFile(process.argv[2]!, 'utf8'));
  if (typeof endpoint !== 'string' || typeof token !== 'string') throw new Error();
  const request = JSON.stringify({ token, name, args }) + '\n';
  if (Buffer.byteLength(request) > MAX_REQUEST_BYTES) {
    return JSON.stringify({ error: 'Request too large. Shorten the text or send fewer operations and refresh the revision between calls.' });
  }
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: endpoint }, () => socket.write(request));
    let reply = '';
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('Timeout')));
    socket.setEncoding('utf8');
    socket.on('error', reject);
    socket.on('data', (chunk: string) => {
      reply += chunk;
      if (reply.length > 1024 * 1024) socket.destroy(new Error('Reply too large'));
    });
    socket.on('end', () => resolve(reply));
  });
}

for (const [name, tool] of Object.entries(tools)) {
  server.registerTool(name, {
    description: tool.description,
    inputSchema: tool.schema,
    annotations: { readOnlyHint: name !== 'notes_write', destructiveHint: name === 'notes_write', openWorldHint: false },
  }, async (args: unknown): Promise<CallToolResult> => {
    try {
      const reply = JSON.parse(await call(name, args));
      return {
        isError: !!reply.error,
        content: [{ type: 'text', text: reply.error ?? JSON.stringify(reply.result) }],
      };
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'Connection unavailable. Check Notes App Settings for this workspace. Verify saved changes before retrying.' }] };
    }
  });
}
void server.connect(new StdioServerTransport());
