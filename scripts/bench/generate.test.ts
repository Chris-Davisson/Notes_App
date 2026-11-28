import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateBench } from './generate';
import { BENCH_SPEC } from './spec';

function walk(root: string, dir = root, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) walk(root, abs, out);
    else out.push(relative(root, abs).split('\\').join('/'));
  }
  return out;
}

function treeHash(root: string): string {
  const h = createHash('sha256');
  for (const rel of walk(root).sort()) h.update(rel).update(readFileSync(join(root, rel)));
  return h.digest('hex');
}

describe('generateBench', () => {
  it('is deterministic and hits every count', { timeout: 180_000 }, () => {
    const a = join(tmpdir(), `notes-bench-a-${process.pid}`);
    const b = join(tmpdir(), `notes-bench-b-${process.pid}`);
    generateBench(a);
    generateBench(b);
    expect(treeHash(a)).toBe(treeHash(b));

    const files = walk(a);
    const notes = files.filter((f) => f.startsWith('notes/') && f.endsWith('.md'));
    expect(notes).toHaveLength(BENCH_SPEC.notes.count);
    expect(Math.max(...notes.map((f) => f.split('/').length - 1))).toBeLessThanOrEqual(BENCH_SPEC.notes.maxDepth);
    expect(files.filter((f) => f.startsWith('pages/') && f.endsWith('index.html'))).toHaveLength(BENCH_SPEC.html.pages);

    const mediaBytes = files.filter((f) => f.startsWith('media/')).reduce((sum, f) => sum + statSync(join(a, f)).size, 0);
    expect(Math.abs(mediaBytes - BENCH_SPEC.media.totalBytes) / BENCH_SPEC.media.totalBytes).toBeLessThan(0.01);

    const board = JSON.parse(readFileSync(join(a, 'bench.canvas'), 'utf8')) as { nodes: { type: string; file?: string }[]; edges: { label?: string }[] };
    const s = BENCH_SPEC.board;
    expect(board.nodes).toHaveLength(s.textNodes + s.fileNodes + s.codeNodes + s.htmlNodes + s.groups);
    expect(board.nodes.filter((n) => /\.(js|css)$/.test(n.file ?? ''))).toHaveLength(s.codeNodes);
    expect(board.nodes.filter((n) => n.type === 'group')).toHaveLength(s.groups);
    expect(board.nodes.filter((n) => n.file?.endsWith('.html'))).toHaveLength(s.htmlNodes);
    expect(board.edges).toHaveLength(s.edges);
    expect(board.edges.filter((e) => e.label)).toHaveLength(s.labeledEdges);

    const raw = notes.map((f) => readFileSync(join(a, f)));
    const share = (pred: (buf: Buffer) => boolean) => raw.filter(pred).length / raw.length;
    expect(share((buf) => buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)).toBeGreaterThan(0);
    expect(share((buf) => buf.includes('\r\n'))).toBeGreaterThan(0.02);
    expect(share((buf) => buf.toString('utf8').startsWith('---') || buf.toString('utf8').startsWith('\ufeff---'))).toBeGreaterThan(0.02);
  });
});
