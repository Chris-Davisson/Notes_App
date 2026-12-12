import { accessSync, chmodSync, constants, existsSync, fstatSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { TERMINAL_ID, type TerminalStart } from '../../contracts/terminal';

/**
 * Block: terminal-host (main). Shells for terminal tabs (Phase 7), on node-pty.
 * Main alone decides what runs: the configured shell, no arguments from the
 * renderer, the app's environment, the workspace root (decision 5). Nothing
 * starts until the renderer asks for an id, and every shell dies when its tab
 * closes, the workspace closes or the app quits (decision 4).
 */

/** The part of node-pty's `IPty` this block uses. */
export interface Pty {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  /** Optional UnixTerminal properties checked before calling native ioctl resize. */
  readonly fd?: number;
  readonly pid?: number;
  readonly _emittedClose?: boolean;
  readonly _boundClose?: boolean;
  readonly _writable?: boolean;
  readonly _socket?: { readonly destroyed?: boolean };
}

export type SpawnPty = (file: string, args: string[], options: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> }) => Pty;

export interface ShellChoice {
  file: string;
  args: string[];
}

/** Login-shell fallbacks, in order, when `$SHELL` names nothing usable. */
const UNIX_SHELLS = ['/bin/zsh', '/bin/bash', '/bin/sh'];
/** A terminal's size is a window's, never more. */
const MAX_CELLS = 2000;

/**
 * The shell for a platform (decision 3): `configured` when set; else Windows
 * PowerShell on Windows, and the login shell (`$SHELL`, then zsh, bash, sh)
 * elsewhere. On macOS the shell starts as a login shell, as Terminal does.
 */
export function chooseShell(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, configured: string, exists: (path: string) => boolean = existsSync): ShellChoice {
  const login = platform === 'darwin' ? ['-l'] : [];
  if (configured) return { file: configured, args: platform === 'win32' ? [] : login };
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] };
  const own = env.SHELL;
  const file = own && exists(own) ? own : (UNIX_SHELLS.find(exists) ?? '/bin/sh');
  return { file, args: login };
}

/** The app's environment for a shell, minus Electron's own switches, with a terminal type xterm.js speaks. */
export function shellEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !k.startsWith('ELECTRON_')) out[k] = v;
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  return out;
}

/**
 * node-pty's macOS helper must be executable before the first spawn. node-pty
 * 1.1.0 ships `prebuilds/darwin-*\/spawn-helper` without the execute bit, and a
 * spawn that fails on it throws from native code in a way that takes Electron's
 * main process down (node-pty issue 845) instead of reaching our catch. So the
 * bit is set here, or the spawn is refused with a plain error. `ptyDir` is
 * node-pty's package folder; in a packaged app the helper is in the asar's
 * unpacked twin, where node-pty itself looks.
 */
export function ensureSpawnHelper(ptyDir: string, arch: string = process.arch): void {
  const dir = ptyDir.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  const helpers = [join(dir, 'build', 'Release', 'spawn-helper'), join(dir, 'build', 'Debug', 'spawn-helper'), join(dir, 'prebuilds', `darwin-${arch}`, 'spawn-helper')];
  for (const helper of helpers) {
    if (!existsSync(helper)) continue;
    try {
      accessSync(helper, constants.X_OK);
      continue;
    } catch {
      // Not executable: fix it below.
    }
    try {
      chmodSync(helper, statSync(helper).mode | 0o111);
    } catch {
      throw new Error(`The terminal helper is not executable and could not be fixed: ${helper}. Run: chmod +x "${helper}"`);
    }
  }
}

const validSize = (n: number) => Number.isInteger(n) && n > 0 && n <= MAX_CELLS;

function isPtyResizable(pty: Pty): boolean {
  if (pty._emittedClose || pty._boundClose || pty._writable === false || pty._socket?.destroyed) return false;
  if (process.platform !== 'win32' && typeof pty.fd === 'number') {
    try {
      fstatSync(pty.fd);
    } catch {
      return false;
    }
  }
  if (typeof pty.pid === 'number' && pty.pid > 0) {
    try {
      process.kill(pty.pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    }
  }
  return true;
}

export interface TerminalHostOptions {
  spawn: SpawnPty;
  shell(): ShellChoice;
  env(): Record<string, string>;
  /** The open workspace's root on disk, or null. */
  cwd(): string | null;
  maxSessions: number;
  onData(id: string, data: string): void;
  onExit(id: string, exitCode: number): void;
}

export interface TerminalHost {
  start(id: string, cols: number, rows: number): TerminalStart;
  input(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  kill(id: string): void;
  /** The workspace closed, the window reloaded, or the app is quitting. */
  killAll(): void;
  readonly size: number;
}

export function createTerminalHost(options: TerminalHostOptions): TerminalHost {
  const sessions = new Map<string, { pty: Pty; cols: number; rows: number }>();

  const forget = (id: string, pty: Pty) => {
    if (sessions.get(id)?.pty === pty) sessions.delete(id);
  };

  return {
    start(id, cols, rows) {
      if (typeof id !== 'string' || !TERMINAL_ID.test(id) || !validSize(cols) || !validSize(rows)) return { ok: false, reason: 'invalid' };
      const shell = options.shell();
      if (sessions.has(id)) return { ok: true, shell: shell.file };
      const cwd = options.cwd();
      if (!cwd) return { ok: false, reason: 'noWorkspace' };
      if (sessions.size >= options.maxSessions) return { ok: false, reason: 'limit' };
      let pty: Pty;
      try {
        pty = options.spawn(shell.file, shell.args, { name: 'xterm-256color', cols, rows, cwd, env: options.env() });
      } catch (error) {
        return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
      }
      sessions.set(id, { pty, cols, rows });
      pty.onData((data) => sessions.get(id)?.pty === pty && options.onData(id, data));
      pty.onExit(({ exitCode }) => {
        if (sessions.get(id)?.pty !== pty) return;
        forget(id, pty);
        options.onExit(id, exitCode);
      });
      return { ok: true, shell: shell.file };
    },
    input(id, data) {
      if (typeof data !== 'string') return;
      try {
        sessions.get(id)?.pty.write(data);
      } catch {
        // The PTY can close while input is in flight.
      }
    },
    resize(id, cols, rows) {
      if (!validSize(cols) || !validSize(rows)) return;
      const entry = sessions.get(id);
      if (!entry || (entry.cols === cols && entry.rows === rows) || !isPtyResizable(entry.pty)) return;
      try {
        entry.pty.resize(cols, rows);
        entry.cols = cols;
        entry.rows = rows;
      } catch {
        // The PTY can close between the check and ioctl (EBADF/ENOTTY).
      }
    },
    kill(id) {
      const entry = sessions.get(id);
      if (!entry) return;
      forget(id, entry.pty);
      try {
        entry.pty.kill();
      } catch {
        // Process already exited.
      }
      options.onExit(id, 0);
    },
    killAll() {
      for (const [id, entry] of [...sessions]) {
        forget(id, entry.pty);
        try {
          entry.pty.kill();
        } catch {
          // Process already exited.
        }
      }
    },
    get size() {
      return sessions.size;
    },
  };
}
