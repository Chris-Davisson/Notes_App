// Build from a clean x64 Windows dependency tree. Reusing the host's node_modules
// can package a Darwin watcher or let a local node-pty build shadow its prebuilds.
import { execFileSync } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Arch, Platform, build } from 'electron-builder';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const output = resolve(pkg.build.directories.output, 'windows-x64');
await mkdir(output, { recursive: true });
const stage = await mkdtemp(join(resolve('release'), 'win-stage-'));
try {
  // Vite and esbuild bundle everything except these two native packages.
  const { name, version, author, description, main, type } = pkg;
  const dependencies = Object.fromEntries(['@parcel/watcher', 'node-pty'].map(key => [key, pkg.dependencies[key]]));
  const manifest = { name, version, author, description, main, type, dependencies };
  await writeFile(join(stage, 'package.json'), JSON.stringify(manifest));
  await cp('package-lock.json', join(stage, 'package-lock.json'));
  execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--os=win32', '--cpu=x64', '--include=optional',
    '--omit=dev', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit' });
  for (const dir of ['dist', 'dist-electron']) await cp(dir, join(stage, dir), { recursive: true });

  await build({
    projectDir: stage,
    targets: Platform.WINDOWS.createTarget(['nsis', 'zip'], Arch.x64),
    publish: 'never',
    config: {
      ...pkg.build,
      icon: resolve(pkg.build.icon),
      directories: { output },
      electronVersion: lock.packages['node_modules/electron'].version,
      npmRebuild: false,
      afterPack: async ({ appOutDir }) => {
        const modules = join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules');
        for (const file of ['@parcel/watcher-win32-x64/watcher.node', 'node-pty/prebuilds/win32-x64/conpty.node',
          'node-pty/prebuilds/win32-x64/conpty_console_list.node', 'node-pty/prebuilds/win32-x64/conpty/OpenConsole.exe']) {
          await access(join(modules, file));
        }
      },
    },
  });
} finally {
  await rm(stage, { recursive: true, force: true });
}
