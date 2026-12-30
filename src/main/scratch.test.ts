import { it, expect } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scratchLifetime as lifetime } from '../contracts/scratch';
import { ScratchStore } from './scratch';

it('expires inactive workspaces at the boundary, protects visible edits and rejects late saves', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scratch-'));
  const file = join(root, 'data');
  let now = 0;
  const clock = () => now;
  const store = new ScratchStore(file, clock);
  try {
    const a = await store.open('a');
    a.draft.body = 'first';
    a.draft.original = { kind: 'captured', text: 'private' };
    await store.save('a', a, 1);
    await store.leave('a', a.lease);
    const b = await store.open('b');
    b.draft.margin = 'margin only';
    await store.save('b', b, 1);
    now = lifetime - 1;
    await store.cleanup();
    expect(await readFile(file, 'utf8')).toContain('private');
    now++;
    await store.cleanup();
    expect(await readFile(file, 'utf8')).not.toContain('private');
    expect(await readFile(file, 'utf8')).toContain('margin only');
    await store.leave('b', b.lease);
    await expect(store.save('b', b, 2)).rejects.toThrow();
    expect(await readFile(file, 'utf8')).not.toContain('margin only');
    const d = await store.open('a');
    d.draft.margin = 'newer';
    d.draft.activity = ++now;
    await store.save('a', d, 1);
    const another = await store.open('a', { lease: d.lease, id: null });
    expect(another.recent[0]?.preview).toBe('Margin only');
    await expect(store.save('a', d, 2)).rejects.toThrow();
    const back = await store.open('a', { lease: another.lease, id: d.draft.id });
    expect(back.draft.activity).toBe(now);
    now += lifetime - 1;
    back.draft.activity = now; // successful copy
    await store.save('a', back, 2);
    now++;
    expect((await new ScratchStore(file, clock).open('a')).draft.margin).toBe('newer');
    now += lifetime;
    expect((await new ScratchStore(file, clock).open('a')).draft.margin).toBe('');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('sets a damaged file aside, starts fresh and expires the copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scratch-'));
  const file = join(root, 'scratch.json');
  const asides = async () => (await readdir(root)).filter((name) => name.includes('.corrupt-'));
  try {
    let count = 0;
    for (const damaged of ['{"a": {"active"', 'null', '{"a":{"drafts":[{"id":"x"}]}}']) {
      await writeFile(file, damaged);
      const store = new ScratchStore(file);
      const page = await store.open('a');
      expect(page.draft.body).toBe('');
      page.draft.body = 'after damage';
      await store.save('a', page, 1);
      expect((await new ScratchStore(file).open('a')).draft.body).toBe('after damage');
      expect(await asides()).toHaveLength(++count);
    }
    const [old] = await asides();
    const saved = (Date.now() - lifetime) / 1000 - 1;
    await utimes(join(root, old!), saved, saved);
    await new ScratchStore(file).cleanup();
    expect(await asides()).toHaveLength(count - 1);
    expect(await asides()).not.toContain(old);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('leaves a file it cannot read in place for a retry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scratch-'));
  try {
    const file = join(root, 'scratch.json');
    await mkdir(file);
    await expect(new ScratchStore(file).open('a')).rejects.toThrow('Could not read Scratch');
    expect(await readdir(root)).toEqual(['scratch.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
