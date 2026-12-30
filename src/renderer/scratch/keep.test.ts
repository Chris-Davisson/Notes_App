import { expect, it } from 'vitest';
import { stem, keep } from './keep';
it('creates portable names from display text', () => {
  expect(stem('\n# **[Hello](https://example.org)** / world?')).toBe('Hello world');
  for (const name of ['***', '..', 'CON', 'NUL.txt', 'LPT1', '<script>', '   ']) expect(stem(name)).toBe('Scratch');
  expect(new TextEncoder().encode(stem('🧩'.repeat(200))).length).toBeLessThan(240);
});
it('retries only collisions and passes the exact source', async () => {
  const paths: string[] = [];
  const raw = '## Hi\r\n  \n';
  await expect(
    keep(raw, async (path, text) => {
      expect(text).toBe(raw);
      paths.push(path);
      return paths.length === 1 ? { ok: false, reason: 'exists' } : { ok: false, reason: 'denied' };
    }),
  ).rejects.toThrow('denied');
  expect(paths).toEqual(['Hi.md', 'Hi 2.md']);
});
