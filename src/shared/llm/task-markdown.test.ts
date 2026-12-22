import { expect, it } from 'vitest';
import { parseTaskMarkdown, taskMarkdown } from './task-markdown';
import { BUILTIN_LLM_TASKS } from './tasks';

it.each(BUILTIN_LLM_TASKS)('round-trips $name as a new custom task', task => {
  const { name, kind, field, prompt } = task;
  expect(parseTaskMarkdown(taskMarkdown(task), 'copy')).toEqual({ name, kind, field, prompt, id: 'copy' });
});

it('preserves placeholders, quoted values, section breaks and model names', () => {
  const task = { id: 'fresh', kind: 'frontmatter' as const, name: 'My "prompt": #1', field: 'summary',
    model: 'local:3b', prompt: 'Use {{text}}\n\n---\n\n# Answer\n{{title}}' };
  const windows = '\uFEFF' + taskMarkdown(task).replaceAll('\n', '\r\n');
  expect(parseTaskMarkdown(windows, 'fresh')).toEqual(task);
});

it('ignores identity, built-in flags and provider configuration from a file', () => {
  const file = '---\ntype: task\nname: Write\nkind: insert-markdown\nid: existing\nbuiltin: true\nbaseUrl: http://example.org\n---\nHi';
  expect(parseTaskMarkdown(file, 'new')).toEqual({ id: 'new', kind: 'insert-markdown', name: 'Write', prompt: 'Hi' });
});

it.each(['', 'kind: unknown', 'kind: frontmatter', 'kind: insert-markdown\nname: Other', 'kind: [svg-icon]'])('rejects invalid metadata %s', line => {
  expect(() => parseTaskMarkdown('---\ntype: task\nname: A\n' + line + '\n---\nHi', 'copy')).toThrow();
});

it('rejects empty or oversized prompts and ordinary notes', () => {
  for (const body of [' ', 'x'.repeat(8001)]) {
    expect(() => parseTaskMarkdown('---\ntype: task\nname: Test\nkind: insert-markdown\n---\n' + body, 'copy')).toThrow();
  }
  expect(() => parseTaskMarkdown('# Note', 'copy')).toThrow();
});
