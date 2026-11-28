import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { behaviorSchema, BUDGET_ROWS } from '../../src/shared/config/schema';

/**
 * `npm run docs:check`: finds drift between the docs and the repo that can be
 * found mechanically. Every rule here mirrors one in `docs/README.md` or
 * `ARCHITECTURE.md`; prose that is merely out of date is still a human (or
 * agent) job.
 */
export interface Finding {
  /** Repo-relative path, POSIX separators. */
  file: string;
  line?: number;
  message: string;
}

/** Folders a doc's backticked path may start with. */
const REPO_ROOTS = ['src/', 'scripts/', 'config/', 'docs/', 'fixtures/', 'bench/', 'eslint-rules/', '.github/'];
/** Paths named on a line that says this are StrataCanvas's or deliberately gone. */
const FOREIGN_LINE = /StrataCanvas|graph_app|\bremoved\b/;
/** A backticked camelCase name with a tunable's suffix is a config key. */
const CONFIG_KEY_LIKE = /^[a-z][a-zA-Z]*(?:Ms|Px|Zoom|Bytes|Size|Count|Days|Globs|PerFrame|Range|Scale)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'release', 'generated', 'workspace', 'scratch', '.git']);
const PROCESSES = new Set(['main', 'renderer', 'shared']);
/** A phase doc's status word and the state `docs/README.md` must show for it. */
const STATE_FOR_STATUS: Record<string, string> = { DONE: 'Done', READY: 'In progress', STAGED: 'Staged' };

const posix = (p: string) => p.split('\\').join('/');

function walk(root: string, dir: string, out: string[]): void {
  for (const name of readdirSync(join(root, dir))) {
    if (SKIP_DIRS.has(name)) continue;
    const rel = dir ? `${dir}/${name}` : name;
    if (statSync(join(root, rel)).isDirectory()) walk(root, rel, out);
    else out.push(rel);
  }
}

/** Body rows of the first markdown table at or after the line that starts with `heading` (which may be the table's own header row). */
export function tableAfter(text: string, heading: string): { cells: string[]; line: number }[] {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith(heading));
  if (start < 0) return [];
  const rows: { cells: string[]; line: number }[] = [];
  let inTable = false;
  for (let i = start; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith('|')) {
      inTable = true;
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push({ cells, line: i + 1 });
    } else if (inTable) break;
  }
  return rows.slice(1); // header row
}

/** Every backticked name in a table cell: `a` / `b` gives both. */
export const ticked = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);

/** Decision numbers in a phase doc's Decisions section, in order. */
export function decisionNumbers(text: string): number[] {
  const start = text.indexOf('\n## Decisions');
  if (start < 0) return [];
  const end = text.indexOf('\n## ', start + 1);
  const section = text.slice(start, end < 0 ? undefined : end);
  return [...section.matchAll(/^(\d+)\. (?:\*|\*\*)/gm)].map((m) => Number(m[1]));
}

/** Numbers in "decisions 9, 20 and 35", "decision 4" or "decisions 26–31". */
export function numbersIn(list: string): number[] {
  const out: number[] = [];
  for (const part of list.split(/,|\band\b/)) {
    const range = /(\d+)\s*[–-]\s*(\d+)/.exec(part);
    if (range) for (let n = Number(range[1]); n <= Number(range[2]); n++) out.push(n);
    else {
      const one = /(\d+)/.exec(part);
      if (one) out.push(Number(one[1]));
    }
  }
  return out;
}

const DECISION_REF = /(?:Phase (\d|S) )?decisions? (\d+(?:\s*(?:[–-]|,|\band\b)\s*\d+)*)/g;

export function checkDocs(root: string): Finding[] {
  const findings: Finding[] = [];
  const read = (rel: string) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  const add = (file: string, message: string, line?: number) => findings.push({ file, line, message });

  const files: string[] = [];
  walk(root, '', files);
  const docs = files.filter((f) => f.endsWith('.md'));
  const blockDocs = files.filter((f) => /^src\/[^/]+\/[^/]+\/BLOCK\.md$/.test(f));
  const phaseDocs = files.filter((f) => /^docs\/phases\/.+\.md$/.test(f));
  const vision = read('docs/VISION.md');
  const readme = read('docs/README.md');
  const architecture = read('ARCHITECTURE.md');

  /* ---------------------------------------------------------------- config keys */
  const behavior = Object.keys(JSON.parse(read('config/behavior.json')) as object);
  const schemaKeys = Object.keys(behaviorSchema.shape);
  const visionKeys = tableAfter(vision, '**Initial Config Values').flatMap((r) => ticked(r.cells[0] ?? ''));
  for (const k of behavior) if (!visionKeys.includes(k)) add('docs/VISION.md', `config key \`${k}\` is in config/behavior.json but not in the Initial Config Values table`);
  for (const k of visionKeys) if (!behavior.includes(k)) add('docs/VISION.md', `Initial Config Values lists \`${k}\`, which config/behavior.json does not have`);
  for (const k of schemaKeys) if (!behavior.includes(k)) add('config/behavior.json', `schema key \`${k}\` is missing`);

  /* ---------------------------------------------------------------- budget rows */
  const budgets = Object.keys(JSON.parse(read('config/budgets.json')) as object);
  const rows: readonly string[] = BUDGET_ROWS;
  const visionRows = tableAfter(vision, '**Performance Budget:**').flatMap((r) => ticked(r.cells[0] ?? ''));
  for (const r of rows) {
    if (!budgets.includes(r)) add('config/budgets.json', `budget row \`${r}\` is missing`);
    if (!visionRows.includes(r)) add('docs/VISION.md', `budget row \`${r}\` is not in the Performance Budget table`);
  }
  for (const r of visionRows) if (!rows.includes(r)) add('docs/VISION.md', `Performance Budget lists \`${r}\`, which is not a budget row`);
  for (const f of files.filter((p) => /^scripts\/bench\/probes\/[^/]+\.ts$/.test(p))) {
    for (const m of read(f).matchAll(/\brow: '([^']+)'/g)) if (!rows.includes(m[1]!)) add(f, `probe row \`${m[1]}\` is not a budget row`);
  }
  for (const f of blockDocs) {
    const owned = /## Budget rows owned\n+([^\n]*)/.exec(read(f))?.[1] ?? '';
    for (const r of ticked(owned)) if (/^[a-zA-Z]+$/.test(r) && !rows.includes(r)) add(f, `owns \`${r}\`, which is not a budget row`);
  }

  /* --------------------------------------------------------------------- blocks */
  const folders = new Map(blockDocs.map((f) => [f.split('/')[2]!, f.split('/')[1]!]));
  const draft = new Set(blockDocs.filter((f) => /Draft/.test(read(f).split('\n')[2] ?? '')).map((f) => f.split('/')[2]!));
  const visionBlocks = new Map(
    tableAfter(vision, '| Block | Process |')
      .filter((r) => PROCESSES.has(r.cells[1] ?? ''))
      .map((r) => [ticked(r.cells[0] ?? '')[0] ?? '', r.cells[1]!]),
  );
  for (const [name, proc] of folders) {
    const listed = visionBlocks.get(name);
    if (!listed) add(`src/${proc}/${name}/BLOCK.md`, `block \`${name}\` is not in VISION's block table`);
    else if (listed !== proc) add('docs/VISION.md', `block \`${name}\` is listed as ${listed} but lives in src/${proc}/`);
  }
  for (const name of visionBlocks.keys()) if (name && !folders.has(name)) add('docs/VISION.md', `block \`${name}\` has no src/<process>/${name}/BLOCK.md`);
  const implemented = new Set(ticked(/Implemented: ([^\n]*?)\.(?: |$)/m.exec(architecture)?.[1] ?? ''));
  if (implemented.size === 0) add('ARCHITECTURE.md', 'no "Implemented:" block list found');
  for (const name of folders.keys()) {
    if (implemented.has(name) && draft.has(name)) add(`src/${folders.get(name)}/${name}/BLOCK.md`, `still marked Draft, but ARCHITECTURE.md lists \`${name}\` as implemented`);
    if (!implemented.has(name) && !draft.has(name)) add('ARCHITECTURE.md', `\`${name}\` is not Draft but is missing from the Implemented list`);
  }
  for (const name of implemented) if (!folders.has(name)) add('ARCHITECTURE.md', `Implemented lists \`${name}\`, which has no BLOCK.md`);

  /* ----------------------------------------------------------- phases and status */
  const decisions = new Map<string, number[]>();
  for (const f of phaseDocs) {
    const id = /phase-(\d)/.exec(f)?.[1] ?? (f.includes('spike') ? 'S' : '');
    const nums = decisionNumbers(read(f));
    decisions.set(id, nums);
    nums.forEach((n, i) => n !== i + 1 && add(f, `decision ${n} is out of sequence (expected ${i + 1})`));
    const status = /^> \*\*Status: ([A-Z]+)/m.exec(read(f))?.[1];
    if (!status) add(f, 'no "> **Status: …**" line');
    const row = tableAfter(readme, '## Status').find((r) => r.cells[1]?.includes(f.slice('docs/'.length)));
    if (!row) add('docs/README.md', `the Status table has no row for ${f}`);
    else if (status && STATE_FOR_STATUS[status] && !row.cells[2]!.replace(/\*/g, '').startsWith(STATE_FOR_STATUS[status]!)) {
      add('docs/README.md', `${f} says ${status}, so its row should start "${STATE_FOR_STATUS[status]}"`, row.line);
    }
  }

  /* ------------------------------------------- per-line: paths, decisions, config */
  // A backticked tunable-looking name that no config key has and no source file uses is a key that went away.
  const sourceText = files.filter((p) => p.startsWith('src/') && /\.tsx?$/.test(p)).map(read).join('\n');
  for (const f of docs) {
    if (f.startsWith('fixtures/')) continue; // the corpus is test input, not docs
    const phase = /^docs\/phases\/phase-(\d)/.exec(f)?.[1] ?? (f === 'docs/phases/spike-md-round-trip.md' ? 'S' : null);
    let foreignSection = false;
    read(f)
      .split('\n')
      .forEach((text, i) => {
        const line = i + 1;
        if (/^#{1,6} /.test(text)) foreignSection = FOREIGN_LINE.test(text);
        if (!FOREIGN_LINE.test(text) && !foreignSection) {
          for (const m of text.matchAll(/`([^`\s]+)`|\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
            const p = (m[1] ?? m[2]!).split('#')[0]!;
            const linked = m[2] !== undefined;
            if (!p || /[*<>…]|\.\.\.|^https?:|^mailto:|\{|\}/.test(p)) continue;
            // Backticked relative paths are checked only when they name a doc (`../README.md`); others are examples.
            const docRef = /^(?:\.\.?\/|phases\/)\S*\.md$/.test(p);
            if (!linked && !docRef && !REPO_ROOTS.some((r) => p.startsWith(r))) continue;
            const candidates = [resolve(root, dirname(f), p), resolve(root, p)];
            if (!candidates.some((c) => existsSync(c.replace(/:\d+$/, '')))) add(f, `\`${p}\` does not exist`, line);
          }
        }
        if (!/Superseded/.test(text)) {
          for (const m of text.matchAll(/`([a-zA-Z]+)`/g)) {
            const k = m[1]!;
            if (CONFIG_KEY_LIKE.test(k) && !behavior.includes(k) && !rows.includes(k) && !sourceText.includes(k)) add(f, `\`${k}\` looks like a config key but config/behavior.json has none`, line);
          }
        }
        for (const m of text.matchAll(DECISION_REF)) {
          const target = m[1] ?? phase;
          if (!target) continue; // a bare "decision N" outside a phase doc names no phase
          if (!m[1] && /Phase (\d|S)\b[^.]*$/.test(text.slice(0, m.index))) continue; // "Phase 3's decision 7"-style; the explicit form is checked
          const have = decisions.get(target);
          if (!have) continue;
          for (const n of numbersIn(m[2]!)) if (!have.includes(n)) add(f, `Phase ${target} has no decision ${n}`, line);
        }
      });
  }

  return findings.map((x) => ({ ...x, file: posix(relative(root, join(root, x.file))) }));
}
