import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { Access, AccessError } from '.';

let dir: string;
let n = 0;
const make = () => Access.create({ registryFile: join(dir, 'app', 'workspaces.json'), caseInsensitive: false, newId: () => `id-${++n}` });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'access-'));
  await mkdir(join(dir, 'ws', 'notes'), { recursive: true });
  await writeFile(join(dir, 'ws', 'notes', 'a.md'), 'a');
  await mkdir(join(dir, 'outside'));
  await writeFile(join(dir, 'outside', 'secret.md'), 's');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('access', () => {
  it('resolves paths inside the granted root and rejects without a workspace', async () => {
    const access = await make();
    await expect(access.resolve('notes/a.md' as WsPath)).rejects.toThrow(AccessError);
    await access.open(join(dir, 'ws'));
    expect(await access.resolve('notes/a.md' as WsPath)).toBe(join(access.root!, 'notes', 'a.md'));
    await expect(access.resolve('notes/missing.md' as WsPath)).rejects.toThrow(/Not found/);
    expect(await access.resolve('notes/new/deep.md' as WsPath, 'new')).toBe(join(access.root!, 'notes', 'new', 'deep.md'));
  });

  it('denies parents, siblings and a sibling whose name starts with the root (from StrataCanvas)', async () => {
    await mkdir(join(dir, 'ws-other'));
    await writeFile(join(dir, 'ws-other', 'x.md'), 'x');
    const access = await make();
    await access.open(join(dir, 'ws'));
    for (const mode of ['existing', 'new'] as const) {
      await expect(access.resolve('../outside/secret.md' as WsPath, mode)).rejects.toThrow(AccessError);
      await expect(access.resolve('../ws-other/x.md' as WsPath, mode)).rejects.toThrow(AccessError);
      await expect(access.resolve('notes/../../outside/new.md' as WsPath, mode)).rejects.toThrow(AccessError);
    }
  });

  it('never takes a dangling link for a free name', async () => {
    try {
      await symlink(join(dir, 'outside', 'not-yet.md'), join(dir, 'ws', 'dangling.md'));
    } catch {
      return; // File symlinks need privileges on some Windows setups.
    }
    const access = await make();
    await access.open(join(dir, 'ws'));
    await expect(access.resolve('dangling.md' as WsPath, 'new')).rejects.toThrow(/Broken link/);
    await expect(access.resolve('dangling.md' as WsPath)).rejects.toThrow(AccessError);
  });

  it('rejects symlinks that escape the root', async () => {
    try {
      await symlink(join(dir, 'outside'), join(dir, 'ws', 'link'), 'junction');
    } catch {
      return; // Symlinks need privileges on some Windows setups.
    }
    const access = await make();
    await access.open(join(dir, 'ws'));
    await expect(access.resolve('link/secret.md' as WsPath)).rejects.toThrow(/Outside/);
    await expect(access.resolve('link/new.md' as WsPath, 'new')).rejects.toThrow(/Outside/);
  });

  it('keeps one id per folder across restarts and remembers the last folder', async () => {
    const first = await make();
    const info = await first.open(join(dir, 'ws'));
    const second = await make();
    expect(await second.lastWorkspacePath()).toBe(first.root);
    expect((await second.open(join(dir, 'ws'))).id).toBe(info.id);
  });

  it('offers Reattach History for a moved folder and binds the old id', async () => {
    const access = await make();
    const old = await access.open(join(dir, 'ws'));
    await rm(join(dir, 'ws'), { recursive: true });
    await mkdir(join(dir, 'moved'));
    const fresh = await access.open(join(dir, 'moved'));
    expect(fresh.id).not.toBe(old.id);
    expect(await access.reattachCandidates()).toMatchObject([{ workspaceId: old.id, label: 'ws' }]);
    expect((await access.reattach(old.id)).id).toBe(old.id);
    const again = await make();
    expect((await again.open(join(dir, 'moved'))).id).toBe(old.id);
    expect(await again.reattachCandidates()).toEqual([]);
  });
});
