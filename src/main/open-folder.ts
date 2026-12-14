import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { shell } from 'electron';

const macOpen = promisify(execFile);

// Ignore relative PATH entries so changing directories cannot change the selected program.
async function executable(name: string): Promise<string | undefined> {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, name);
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch { /* Try the next entry. */ }
  }
}

function launch(program: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

export async function openFolder(folder: string, target: 'files' | 'terminal') {
  if (!(await stat(folder)).isDirectory()) throw new Error('Choose a folder to open.');
  if (target === 'files') {
    if (process.platform === 'darwin') {
      await macOpen('/usr/bin/open', ['-a', 'Finder', folder]);
      return;
    }
    if (process.platform === 'win32') {
      const commander = await executable('OneCommander.exe');
      if (commander) return launch(commander, [folder], folder);
    }
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
    return;
  }
  if (target !== 'terminal') throw new Error('Unknown folder action.');
  if (process.platform === 'win32') {
    const wt = await executable('wt.exe');
    if (wt) return launch(wt, ['-d', '.'], folder);
    return launch(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), ['/d'], folder);
  }
  const ghostty = await executable('ghostty');
  if (process.platform === 'darwin') {
    for (const app of ['/Applications/Ghostty.app', join(process.env.HOME ?? '/', 'Applications/Ghostty.app')]) {
      if (await stat(app).then((s) => s.isDirectory(), () => false)) {
        await macOpen('/usr/bin/open', ['-a', app, folder]);
        return;
      }
    }
    if (!ghostty) {
      await macOpen('/usr/bin/open', ['-a', 'Terminal', folder]);
      return;
    }
  }
  if (ghostty) return launch(ghostty, ['--working-directory=' + folder], folder);
  for (const name of [process.env.TERMINAL, 'xdg-terminal-exec', 'x-terminal-emulator', 'gnome-terminal', 'konsole', 'kitty', 'alacritty', 'xterm']) {
    if (!name || !/^[\w.-]+$/.test(name)) continue;
    const program = await executable(name);
    if (program) return launch(program, [], folder);
  }
  throw new Error('No terminal found on PATH.');
}
