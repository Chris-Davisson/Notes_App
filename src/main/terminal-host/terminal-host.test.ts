import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseShell, createTerminalHost, ensureSpawnHelper, shellEnv, type Pty, type SpawnPty } from '.';

const ID = '0f6b2c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e';
const ID2 = '1f6b2c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e';

function fakePty() {
  const spawned: { file: string; args: string[]; cwd: string; cols: number; rows: number; pty: Pty & { written: string[]; killed: boolean; exit(code: number): void; out(d: string): void; size: [number, number] } }[] = [];
  const spawn: SpawnPty = (file, args, options) => {
    let onData = (_d: string) => {};
    let onExit = (_e: { exitCode: number }) => {};
    const pty = {
      written: [] as string[],
      killed: false,
      size: [options.cols, options.rows] as [number, number],
      onData: (l: (d: string) => void) => (onData = l),
      onExit: (l: (e: { exitCode: number }) => void) => (onExit = l),
      write(d: string) {
        this.written.push(d);
      },
      resize(c: number, r: number) {
        this.size = [c, r];
      },
      kill() {
        this.killed = true;
        onExit({ exitCode: 1 });
      },
      exit: (code: number) => onExit({ exitCode: code }),
      out: (d: string) => onData(d),
    };
    spawned.push({ file, args, cwd: options.cwd, cols: options.cols, rows: options.rows, pty });
    return pty;
  };
  return { spawn, spawned };
}

function host(cwd: string | null = '/ws', maxSessions = 2) {
  const { spawn, spawned } = fakePty();
  const events: string[] = [];
  const h = createTerminalHost({
    spawn,
    shell: () => ({ file: '/bin/zsh', args: ['-l'] }),
    env: () => ({ TERM: 'xterm-256color' }),
    cwd: () => cwd,
    maxSessions,
    onData: (id, data) => events.push(`data ${id.slice(0, 2)} ${data}`),
    onExit: (id, code) => events.push(`exit ${id.slice(0, 2)} ${code}`),
  });
  return { h, spawned, events };
}

describe('terminal-host', () => {
  it('starts the configured shell in the workspace root, once per id, and relays output', () => {
    const { h, spawned, events } = host();
    expect(h.start(ID, 80, 24)).toEqual({ ok: true, shell: '/bin/zsh' });
    expect(h.start(ID, 80, 24)).toEqual({ ok: true, shell: '/bin/zsh' });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toMatchObject({ file: '/bin/zsh', args: ['-l'], cwd: '/ws', cols: 80, rows: 24 });
    spawned[0]!.pty.out('hello');
    h.input(ID, 'ls\r');
    h.resize(ID, 100, 30);
    expect(events).toEqual(['data 0f hello']);
    expect(spawned[0]!.pty.written).toEqual(['ls\r']);
    expect(spawned[0]!.pty.size).toEqual([100, 30]);
  });

  it('refuses bad ids and sizes, no workspace, and more than the limit', () => {
    expect(host().h.start('not-a-uuid', 80, 24)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(host().h.start(ID, 0, 24)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(host().h.start(ID, 80.5, 24)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(host(null).h.start(ID, 80, 24)).toMatchObject({ ok: false, reason: 'noWorkspace' });
    const { h } = host('/ws', 1);
    h.start(ID, 80, 24);
    expect(h.start(ID2, 80, 24)).toMatchObject({ ok: false, reason: 'limit' });
  });

  it('kills one shell on its tab closing, every shell on killAll, and forgets a shell that exits', () => {
    const { h, spawned, events } = host();
    h.start(ID, 80, 24);
    h.start(ID2, 80, 24);
    h.kill(ID);
    expect(spawned[0]!.pty.killed).toBe(true);
    expect(events).toEqual(['exit 0f 0']);
    spawned[1]!.pty.exit(3);
    expect(events).toEqual(['exit 0f 0', 'exit 1f 3']);
    expect(h.size).toBe(0);
    h.start(ID, 80, 24);
    h.killAll();
    expect(spawned[2]!.pty.killed).toBe(true);
    expect(h.size).toBe(0);
    h.input(ID, 'x');
    expect(spawned[2]!.pty.written).toEqual([]);
  });

  it('chooses PowerShell on Windows and the login shell elsewhere', () => {
    expect(chooseShell('win32', {}, '')).toEqual({ file: 'powershell.exe', args: ['-NoLogo'] });
    expect(chooseShell('win32', {}, 'pwsh.exe')).toEqual({ file: 'pwsh.exe', args: [] });
    const has = (paths: string[]) => (p: string) => paths.includes(p);
    expect(chooseShell('darwin', { SHELL: '/opt/homebrew/bin/fish' }, '', has(['/opt/homebrew/bin/fish']))).toEqual({ file: '/opt/homebrew/bin/fish', args: ['-l'] });
    expect(chooseShell('darwin', { SHELL: '/gone' }, '', has(['/bin/zsh', '/bin/bash']))).toEqual({ file: '/bin/zsh', args: ['-l'] });
    expect(chooseShell('linux', {}, '', has(['/bin/bash']))).toEqual({ file: '/bin/bash', args: [] });
    expect(chooseShell('linux', {}, '', has([]))).toEqual({ file: '/bin/sh', args: [] });
  });

  it("passes the app's environment without Electron's switches", () => {
    expect(shellEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', HOME: '/h', EMPTY: undefined })).toEqual({ PATH: '/bin', HOME: '/h', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });

  it.skipIf(process.platform === 'win32')("makes node-pty's macOS spawn-helper executable before the first spawn (node-pty issue 845)", () => {
    const pty = mkdtempSync(join(tmpdir(), 'pty-'));
    const prebuilt = join(pty, 'prebuilds', 'darwin-arm64');
    mkdirSync(prebuilt, { recursive: true });
    writeFileSync(join(prebuilt, 'spawn-helper'), '');
    chmodSync(join(prebuilt, 'spawn-helper'), 0o644);
    ensureSpawnHelper(pty, 'arm64');
    expect(statSync(join(prebuilt, 'spawn-helper')).mode & 0o777).toBe(0o755);
    expect(() => ensureSpawnHelper(join(pty, 'missing'), 'arm64')).not.toThrow();
  });

  it('skips redundant or closing resizes and swallows errors from a dying PTY', () => {
    const { h, spawned } = host();
    h.start(ID, 80, 24);
    const pty = spawned[0]!.pty as Pty & {
      resizeCount?: number;
      _boundClose?: boolean;
      _emittedClose?: boolean;
      _socket?: { destroyed?: boolean };
    };
    let resizeCalls = 0;
    pty.resize = () => {
      resizeCalls++;
      throw new Error('ioctl(2) failed, EBADF');
    };
    // Unchanged dimensions should not call into the PTY at all.
    h.resize(ID, 80, 24);
    expect(resizeCalls).toBe(0);
    // Closing PTYs must not call into native resize at all.
    pty._boundClose = true;
    h.resize(ID, 90, 30);
    expect(resizeCalls).toBe(0);
    pty._boundClose = false;
    pty._socket = { destroyed: true };
    h.resize(ID, 90, 30);
    expect(resizeCalls).toBe(0);
    // Even if the PTY closes mid-call and throws, resize/write/kill never crash main.
    pty._socket = { destroyed: false };
    expect(() => h.resize(ID, 90, 30)).not.toThrow();
    expect(resizeCalls).toBe(1);
    pty.write = () => { throw new Error('EIO'); };
    pty.kill = () => { throw new Error('ESRCH'); };
    expect(() => h.input(ID, 'ls\r')).not.toThrow();
    expect(() => h.kill(ID)).not.toThrow();
  });

  it.skipIf(process.platform !== 'darwin')('catches node-pty native errors without SIGABRT even when watcher is loaded first', () => {
    // On macOS, dyld coalesces weak Napi::details::CallbackData::Wrapper symbols
    // across native addons. Loading @parcel/watcher (compiled without C++ exceptions)
    // before node-pty causes any Napi::Error throw in pty.node (such as PtyResize EBADF)
    // to call std::terminate() / SIGABRT unless node-pty loads first.
    const dir = mkdtempSync(join(tmpdir(), 'pty-watcher-abi-'));
    try {
      const script = [
        'import { createWatcher } from "./src/main/watcher/index.ts";',
        'import { createRequire } from "node:module";',
        'const require = createRequire(import.meta.url);',
        `const w = await createWatcher({ root: ${JSON.stringify(dir)}, caseInsensitive: true, ignoreGlobs: [] });`,
        'const pty = require("node-pty");',
        'const p = pty.spawn("/usr/bin/true", [], { cols: 80, rows: 24, cwd: process.cwd() });',
        'await new Promise((r) => p.onExit(r));',
        'let caught = "";',
        'try { p.resize(90, 30); } catch (e) { caught = String(e.message ?? e); }',
        'await w.close();',
        'if (!caught.includes("ioctl")) process.exit(2);',
      ].join('\n');
      const res = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });
      expect(res.signal).toBeNull();
      expect(res.status, res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
