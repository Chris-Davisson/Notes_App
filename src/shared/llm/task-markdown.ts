import type { LlmTask } from '../../contracts/llm';
import { readFrontmatter, yamlScalar } from '../article';
import { TASK_KINDS } from './tasks';

/** Only the task travels. Identity, built-in status and connection settings stay local. */
export function taskMarkdown(task: LlmTask): string {
  return [
    '---', 'type: task', 'name: ' + yamlScalar(task.name), 'kind: ' + task.kind,
    ...(task.kind === 'frontmatter' ? ['field: ' + yamlScalar(task.field || 'summary')] : []),
    ...(task.model ? ['model: ' + yamlScalar(task.model)] : []),
    '---', '', task.prompt.trim(), '',
  ].join('\n');
}

/** Import into a fresh draft. Reject invalid prompts instead of truncating them or falling back to built-ins. */
export function parseTaskMarkdown(source: string, id: string): LlmTask {
  const { end, properties } = readFrontmatter(source);
  const fields = new Map<string, string>();
  for (const { key, value } of properties) {
    if (fields.has(key) || typeof value !== 'string' || /[\r\n\0]/.test(value)) throw new Error('Expected one plain value for ' + key + '.');
    fields.set(key, value.trim());
  }
  if (!end || fields.get('type') !== 'task') throw new Error('Choose Markdown with type: task in its frontmatter.');
  const name = fields.get('name');
  const kind = TASK_KINDS.find(k => k.value === fields.get('kind'))?.value;
  const field = fields.get('field');
  const model = fields.get('model');
  const prompt = source.slice(end).replace(/\r\n?/g, '\n').trim();
  if (!name || name.length > 100) throw new Error('Task name must be 1–100 characters.');
  if (!kind) throw new Error('Expected a supported task kind, such as insert-markdown.');
  if (kind === 'frontmatter' && (!field || field.length > 60)) throw new Error('Specify a property field of 1–60 characters.');
  if (model && model.length > 160) throw new Error('Model name exceeds 160 characters.');
  if (!prompt || prompt.includes('\0') || prompt.length > 8000) throw new Error('The Markdown body must contain a prompt of 1–8,000 characters.');
  return { id, name, kind, prompt, ...(kind === 'frontmatter' && field ? { field } : {}), ...(model ? { model } : {}) };
}
