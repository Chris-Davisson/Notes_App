import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { SelfBuildResult, SelfStatus } from '../contracts/app';
import type { CanvasData, CanvasEdge, CanvasNode } from '../contracts/canvas';
import { getConfig } from '../shared/config';
import { DEFAULT_CANVAS_FORMAT, serializeCanvas } from '../shared/canvas-format';

/**
 * Self-hosting & live self-introspection glue for Notes App (main process).
 * Lets Notes App open its own repository, map its own block architecture onto
 * an interactive `.canvas` board, verify its own types/docs, and rebuild itself.
 */

export function findSelfSourceRoot(candidates: readonly string[]): string | null {
  for (const start of candidates) {
    let dir = resolve(start);
    for (let depth = 0; depth < 6; depth++) {
      const pkg = join(dir, 'package.json');
      const ipc = join(dir, 'src', 'contracts', 'ipc.ts');
      if (existsSync(pkg) && existsSync(ipc)) return dir;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

async function countEntriesMatching(dir: string, pred: (name: string) => boolean): Promise<number> {
  try {
    const names = await readdir(dir);
    return names.filter(pred).length;
  } catch {
    return 0;
  }
}

async function countBlocksIn(root: string): Promise<number> {
  let count = 0;
  for (const proc of ['main', 'renderer', 'shared']) {
    try {
      const subs = await readdir(join(root, 'src', proc), { withFileTypes: true });
      for (const d of subs) {
        if (d.isDirectory() && existsSync(join(root, 'src', proc, d.name, 'BLOCK.md'))) count++;
      }
    } catch {
      // Missing folder in non-self workspace.
    }
  }
  return count;
}

export async function inspectSelfStatus(selfRoot: string | null, openRoot: string | null, caseInsensitive: boolean): Promise<SelfStatus> {
  const norm = (p: string) => (caseInsensitive ? resolve(p).toLowerCase() : resolve(p));
  const isSelfWorkspace = Boolean(selfRoot && openRoot && norm(selfRoot) === norm(openRoot));
  const target = openRoot && existsSync(join(openRoot, 'src')) ? openRoot : selfRoot;
  const blockCount = target ? await countBlocksIn(target) : 0;
  const contractCount = target ? await countEntriesMatching(join(target, 'src', 'contracts'), (n) => n.endsWith('.ts')) : 0;
  const themeCount = Object.keys(getConfig().tokens.themes).length;

  return {
    available: selfRoot !== null,
    isSelfWorkspace,
    rootLabel: selfRoot ? basename(selfRoot) : '',
    blockCount,
    contractCount,
    themeCount,
    nodeVersion: process.versions.node,
    electronVersion: process.versions.electron ?? 'node',
  };
}

interface DiscoveredBlock {
  name: string;
  proc: 'shared' | 'main' | 'renderer';
  file: string;
  deps: string[];
}

async function entryFileForBlock(root: string, proc: string, name: string): Promise<string> {
  const folder = join(root, 'src', proc, name);
  try {
    const files = await readdir(folder);
    const preferred = ['index.ts', 'index.tsx', 'AppShell.tsx', 'WhiteboardView.tsx', 'MarkdownView.tsx', 'RichNoteView.tsx', 'CodeView.tsx', 'ViewRenderer.tsx', 'SettingsView.tsx', 'SearchView.tsx', 'LinksPanel.tsx'];
    for (const p of preferred) {
      if (files.includes(p)) return `src/${proc}/${name}/${p}`;
    }
    const firstTs = files.find((f) => /\.tsx?$/.test(f) && !f.includes('.test.'));
    if (firstTs) return `src/${proc}/${name}/${firstTs}`;
  } catch {
    // Fallback to BLOCK.md.
  }
  return `src/${proc}/${name}/BLOCK.md`;
}

function parseBlockDeps(blockMd: string): string[] {
  const sec = /## Dependencies\s+([\s\S]*?)(?:\n## |\s*$)/.exec(blockMd)?.[1] ?? '';
  const tokens = new Set<string>();
  for (const m of sec.matchAll(/`?([a-z][a-z0-9-]+)`?/g)) {
    const t = m[1]!;
    if (t !== 'none' && t !== 'and' && t !== 'with' && t !== 'the' && t !== 'contracts') tokens.add(t);
  }
  return [...tokens];
}

export async function synthesizeArchitectureCanvas(workspaceRoot: string): Promise<string> {
  const blocks: DiscoveredBlock[] = [];
  for (const proc of ['shared', 'main', 'renderer'] as const) {
    const procDir = join(workspaceRoot, 'src', proc);
    if (!existsSync(procDir)) continue;
    const entries = await readdir(procDir, { withFileTypes: true });
    for (const d of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!d.isDirectory()) continue;
      const mdPath = join(procDir, d.name, 'BLOCK.md');
      if (!existsSync(mdPath)) continue;
      const md = await readFile(mdPath, 'utf8').catch(() => '');
      const file = await entryFileForBlock(workspaceRoot, proc, d.name);
      blocks.push({ name: d.name, proc, file, deps: parseBlockDeps(md) });
    }
  }

  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];

  if (blocks.length === 0) {
    // Generic workspace architecture overview when called outside Notes App source.
    nodes.push({
      id: 'welcome-arch',
      type: 'text',
      text: '# Workspace Architecture Board\nDrop files from the sidebar or use **Open App Source** to map Notes App itself.',
      x: 0,
      y: 0,
      width: 420,
      height: 160,
      color: '5',
    });
    return serializeCanvas({ nodes, edges } satisfies CanvasData, DEFAULT_CANVAS_FORMAT);
  }

  // Header overview & contracts card
  if (existsSync(join(workspaceRoot, 'ARCHITECTURE.md'))) {
    nodes.push({
      id: 'doc-architecture',
      type: 'file',
      file: 'ARCHITECTURE.md',
      x: -460,
      y: -340,
      width: 420,
      height: 240,
      color: '5',
    });
  }
  if (existsSync(join(workspaceRoot, 'src', 'contracts', 'ipc.ts'))) {
    nodes.push({
      id: 'contracts-ipc',
      type: 'file',
      file: 'src/contracts/ipc.ts',
      x: 20,
      y: -340,
      width: 420,
      height: 240,
      color: '3',
    });
  }

  const columns: { proc: DiscoveredBlock['proc']; title: string; color: string; baseX: number }[] = [
    { proc: 'shared', title: '1. Shared Process-Agnostic Blocks', color: '3', baseX: -760 },
    { proc: 'main', title: '2. Main Process (Disk, Sandbox, Index, Shell)', color: '5', baseX: -220 },
    { proc: 'renderer', title: '3. Renderer Process (Buffers, Editors, Canvas)', color: '6', baseX: 480 },
  ];

  const cardW = 240;
  const cardH = 150;
  const gapX = 28;
  const gapY = 28;
  const knownBlocks = new Set(blocks.map((b) => b.name));

  for (const col of columns) {
    const list = blocks.filter((b) => b.proc === col.proc);
    if (list.length === 0) continue;
    const subCols = col.proc === 'shared' ? 1 : 2;
    const rows = Math.ceil(list.length / subCols);
    const groupW = subCols * cardW + (subCols - 1) * gapX + 64;
    const groupH = rows * cardH + Math.max(0, rows - 1) * gapY + 84;

    nodes.push({
      id: `group-${col.proc}`,
      type: 'group',
      label: col.title,
      x: col.baseX - 32,
      y: -40,
      width: groupW,
      height: groupH,
      color: col.color,
    });

    list.forEach((b, idx) => {
      const c = idx % subCols;
      const r = Math.floor(idx / subCols);
      nodes.push({
        id: `block-${b.name}`,
        type: 'file',
        file: b.file,
        x: col.baseX + c * (cardW + gapX),
        y: 20 + r * (cardH + gapY),
        width: cardW,
        height: cardH,
        color: col.color,
      });
    });
  }

  let edgeIdx = 0;
  for (const b of blocks) {
    for (const dep of b.deps) {
      if (dep !== b.name && knownBlocks.has(dep)) {
        edges.push({
          id: `dep-${++edgeIdx}`,
          fromNode: `block-${b.name}`,
          toNode: `block-${dep}`,
          label: 'uses',
        });
      }
    }
  }

  return serializeCanvas({ nodes, edges } satisfies CanvasData, DEFAULT_CANVAS_FORMAT);
}

function augmentedEnv(): NodeJS.ProcessEnv {
  const sep = process.platform === 'win32' ? ';' : ':';
  const extra = process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'];
  const current = process.env.PATH ?? '';
  return { ...process.env, PATH: [...extra, current].filter(Boolean).join(sep) };
}

function runNpmScript(cwd: string, script: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolvePromise) => {
    const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const child = spawn(cmd, ['run', script], {
      cwd,
      env: augmentedEnv(),
      shell: process.platform === 'win32',
    });
    const chunks: string[] = [];
    child.stdout?.on('data', (d: Buffer) => chunks.push(d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => chunks.push(d.toString('utf8')));
    child.on('error', (err) => resolvePromise({ ok: false, output: err.message }));
    child.on('close', (code) => resolvePromise({ ok: code === 0, output: chunks.join('') }));
  });
}

export async function runSelfBuild(selfRoot: string | null, mode: 'check' | 'build'): Promise<SelfBuildResult> {
  if (!selfRoot) return { ok: false, durationMs: 0, log: 'Self-source workspace was not found on disk.' };
  const start = Date.now();
  const scripts = mode === 'check' ? ['tokens', 'typecheck', 'docs:check'] : ['build'];
  const logs: string[] = [];
  for (const s of scripts) {
    logs.push(`$ npm run ${s}`);
    const res = await runNpmScript(selfRoot, s);
    logs.push(res.output.trim());
    if (!res.ok) {
      return { ok: false, durationMs: Date.now() - start, log: logs.filter(Boolean).join('\n\n') };
    }
  }
  return { ok: true, durationMs: Date.now() - start, log: logs.filter(Boolean).join('\n\n') };
}
