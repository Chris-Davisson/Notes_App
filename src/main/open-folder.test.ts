import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), openPath: vi.fn(), access: vi.fn(), stat: vi.fn() }));
vi.mock('node:child_process', async (original) => ({ ...await original<typeof import('node:child_process')>(), spawn: mocks.spawn }));
vi.mock('node:fs/promises', () => ({ access: mocks.access, stat: mocks.stat }));
vi.mock('electron', () => ({ shell: { openPath: mocks.openPath } }));
import { openFolder } from './open-folder';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('desktop folder launchers', () => {
  const folder = join(process.cwd(), 'Folder & notes');
  const bin = join(process.cwd(), 'bin');
  function setup(platform: string, program: string) {
    vi.stubEnv('PATH', bin);
    vi.stubGlobal('process', { ...process, platform });
    mocks.access.mockImplementation(async (path) => {
      if (path !== join(bin, program)) throw new Error('Missing');
    });
    mocks.stat.mockImplementation(async (path) => ({ isDirectory: () => path === folder, isFile: () => path === join(bin, program) }));
    mocks.spawn.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });
  }

  it('passes the folder to Ghostty as a single argument', async () => {
    setup('linux', 'ghostty');
    await openFolder(folder, 'terminal');
    expect(mocks.spawn).toHaveBeenCalledWith(join(bin, 'ghostty'), ['--working-directory=' + folder], expect.objectContaining({ cwd: folder }));
  });

  it('uses OneCommander on PATH or falls back to the system handler', async () => {
    setup('win32', 'OneCommander.exe');
    await openFolder(folder, 'files');
    expect(mocks.spawn).toHaveBeenCalledWith(join(bin, 'OneCommander.exe'), [folder], expect.objectContaining({ cwd: folder }));
    mocks.access.mockRejectedValue(new Error('Missing'));
    await openFolder(folder, 'files');
    expect(mocks.openPath).toHaveBeenCalledWith(folder);
  });
});
