import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DamagedFile, onDamaged, readJson, writeJsonAtomic } from './app-data';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'app-data-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('app data JSON', () => {
  it('reads, falls back for a missing file, and keeps a damaged one aside so a write cannot destroy it', async () => {
    const seen: DamagedFile[] = [];
    const off = onDamaged((entry) => seen.push(entry));
    try {
      const file = join(dir, 'workspaces.json');
      expect(await readJson(file, { workspaces: [] })).toEqual({ workspaces: [] });
      expect(seen).toEqual([]);
      await writeJsonAtomic(file, { workspaces: ['a'] });
      expect(await readJson(file, { workspaces: [] })).toEqual({ workspaces: ['a'] });

      await writeFile(file, '{"workspaces": ["a", "b"');
      expect(await readJson(file, { workspaces: [] })).toEqual({ workspaces: [] });
      await writeJsonAtomic(file, { workspaces: [] });
      const kept = (await readdir(dir)).filter((name) => name.startsWith('workspaces.json.corrupt-'));
      expect(kept).toHaveLength(1);
      expect(await readFile(join(dir, kept[0]!), 'utf8')).toBe('{"workspaces": ["a", "b"');
      expect(seen.filter((e) => e.file === file)).toEqual([{ file, backup: join(dir, kept[0]!) }]);
    } finally {
      off();
    }
  });

  it('moves valid non-object JSON aside when an object fallback is expected, while allowing primitive fallbacks', async () => {
    const seen: DamagedFile[] = [];
    const off = onDamaged((entry) => seen.push(entry));
    try {
      const objFile = join(dir, 'state.json');
      await writeFile(objFile, 'null');
      expect(await readJson(objFile, { version: 1 })).toEqual({ version: 1 });
      const keptNull = (await readdir(dir)).filter((name) => name.startsWith('state.json.corrupt-'));
      expect(keptNull).toHaveLength(1);
      expect(seen.filter((e) => e.file === objFile)).toEqual([{ file: objFile, backup: join(dir, keptNull[0]!) }]);

      await writeFile(objFile, '[]');
      expect(await readJson(objFile, { version: 1 })).toEqual({ version: 1 });
      expect((await readdir(dir)).filter((name) => name.startsWith('state.json.corrupt-'))).toHaveLength(2);

      const boolFile = join(dir, 'flag.json');
      await writeFile(boolFile, 'true');
      expect(await readJson(boolFile, false)).toBe(true);
      expect(seen.filter((e) => e.file === boolFile)).toEqual([]);
    } finally {
      off();
    }
  });
});
