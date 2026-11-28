import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { checkDocs, numbersIn } from './check';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const COPIED = ['ARCHITECTURE.md', 'README.md', 'docs', 'src', 'scripts', 'config', 'fixtures', 'eslint-rules', '.github', 'bench/README.md'];
const SKIP = /[\\/](node_modules|dist|dist-electron|release|generated|workspace|scratch)([\\/]|$)/;

const scratch = mkdtempSync(join(tmpdir(), 'docs-check-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;
let repo: string;

/** A fresh copy of the repo's docs and sources to plant drift in. */
beforeEach(() => {
  repo = join(scratch, String(n++));
  for (const p of COPIED) cpSync(join(ROOT, p), join(repo, p), { recursive: true, filter: (src) => !SKIP.test(src.slice(ROOT.length)) });
});

const edit = (rel: string, change: (text: string) => string) => {
  const file = join(repo, rel);
  const before = readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`edit to ${rel} changed nothing`);
  writeFileSync(file, after);
};
const messages = () => checkDocs(repo).map((f) => `${f.file}: ${f.message}`);

describe('docs:check', () => {
  it('finds nothing in the repo as it is', () => {
    expect(checkDocs(ROOT)).toEqual([]);
  });

  it('reads decision lists and ranges', () => {
    expect(numbersIn('9, 20 and 35')).toEqual([9, 20, 35]);
    expect(numbersIn('26–29')).toEqual([26, 27, 28, 29]);
  });

  it('catches a config key missing from VISION, and one VISION lists that is gone', () => {
    edit('docs/VISION.md', (t) => t.replace(/^\| `liveCardZoom` \|.*\n/m, '').replace('| `cullingMarginPx` |', '| `cullingMarginPx` / `goneKeyMs` |'));
    expect(messages()).toEqual(
      expect.arrayContaining([expect.stringContaining('`liveCardZoom` is in config/behavior.json but not in the Initial Config Values table'), expect.stringContaining('lists `goneKeyMs`')]),
    );
  });

  it('catches a budget row missing from VISION and a probe for a row that does not exist', () => {
    edit('docs/VISION.md', (t) => t.replace(/^\| `idleCpu` \|.*\n/m, ''));
    edit('scripts/bench/probes/idle-cpu.ts', (t) => t.replace("row: 'idleCpu'", "row: 'idleCPU'"));
    expect(messages()).toEqual(expect.arrayContaining([expect.stringContaining('`idleCpu` is not in the Performance Budget table'), expect.stringContaining('probe row `idleCPU`')]));
  });

  it('catches block drift: a Draft marker on an implemented block, a block VISION lacks', () => {
    edit('src/main/access/BLOCK.md', (t) => t.replace('> **Owning phase', '> **Draft. Owning phase'));
    edit('docs/VISION.md', (t) => t.replace(/^\| `web-view` \|.*\n/m, ''));
    expect(messages()).toEqual(expect.arrayContaining([expect.stringContaining('still marked Draft'), expect.stringContaining('`web-view` is not in VISION')]));
  });

  it('catches a missing path, a decision that does not exist, and a config key that went away', () => {
    edit('src/renderer/web-view/BLOCK.md', (t) => `${t}\n- See \`src/renderer/web-view/gone.ts\` (Phase 5 decision 99); tuned by \`snapshotMaxScale\`.\n`);
    expect(messages()).toEqual(
      expect.arrayContaining([
        expect.stringContaining('`src/renderer/web-view/gone.ts` does not exist'),
        expect.stringContaining('Phase 5 has no decision 99'),
        expect.stringContaining('`snapshotMaxScale` looks like a config key'),
      ]),
    );
  });

  it('catches a phase whose status disagrees with the README table', () => {
    edit('docs/phases/phase-6-graph-search-llm-context.md', (t) => t.replace('**Status: STAGED.**', '**Status: DONE.**'));
    expect(messages()).toEqual(expect.arrayContaining([expect.stringContaining('says DONE, so its row should start "Done"')]));
  });
});
