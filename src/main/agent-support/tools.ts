import { z } from 'zod';

const topics = ['workspace', 'notes', 'wiki', 'spatial', 'tasks'] as const;
export type Topic = typeof topics[number];
const call = z.strictObject({
  action: z.string().min(1).max(64),
  input: z.record(z.string(), z.unknown()).optional().describe('Arguments from notes_discover for this action.'),
});

// These are the only schemas advertised at initialization. Keep reads and writes separate for client approval.
export const tools = {
  notes_discover: {
    description: 'Start here. List Notes App topics, ask for a topic workflow, or get one action’s input schema and required permission.',
    schema: z.strictObject({ topic: z.enum(topics).optional(), action: z.string().max(64).optional() }),
  },
  notes_read: { description: 'Read saved content and context. Discover workspace, search, notes, wiki links or tasks first.', schema: call },
  notes_write: { description: 'Make one permission-checked change. Discover the action first. Existing files require a revision from read_document or outline.', schema: call },
};
export type ToolName = keyof typeof tools;
export const TIMEOUT_MS = 15_000;
// Leave room for a full Markdown match and replacement, including multi-byte text.
export const MAX_REQUEST_BYTES = 256 * 1024;
