import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORPUS_DIR, corpusFiles } from './corpus';
import { type BlockResult, runFile } from './run';

/** Writes fixtures/md-corpus/REPORT.md. The hand-written notes section survives regeneration. */
const REPORT = join(CORPUS_DIR, 'REPORT.md');
const NOTES_START = '<!-- notes:start -->';
const NOTES_END = '<!-- notes:end -->';
const LIBRARIES = ['unified', 'remark-parse', 'remark-stringify', 'remark-gfm', 'remark-frontmatter', 'mdast-util-to-markdown', 'prosemirror-model'];

const version = (pkg: string) =>
  (JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'node_modules', pkg, 'package.json'), 'utf8')) as { version: string }).version;

function previousNotes(): string {
  try {
    const old = readFileSync(REPORT, 'utf8');
    const a = old.indexOf(NOTES_START);
    const b = old.indexOf(NOTES_END);
    if (a >= 0 && b > a) return old.slice(a, b + NOTES_END.length);
  } catch {
    // First run.
  }
  return `${NOTES_START}\n_No notes yet._\n${NOTES_END}`;
}

const pass = (ok: boolean) => (ok ? 'pass' : '**FAIL**');
const count = (rs: BlockResult[], f: (r: BlockResult) => boolean) => rs.filter(f).length;

const results = corpusFiles().map(runFile);
const rows = results.map((r) => {
  const edits = r.results.filter((x) => x.op === 'edit');
  const structural = r.results.filter((x) => x.op !== 'edit');
  const patchOk = edits.every((x) => x.problems.length === 0 && (x.outcome === 'patched' || x.outcome === 'skipped'));
  const enc = [r.file.eol.toUpperCase(), r.file.bom ? 'BOM' : ''].filter(Boolean).join(' + ');
  const maxLines = Math.max(0, ...edits.map((x) => x.changedLines));
  const structuralOk = structural.every((x) => x.problems.length === 0);
  return {
    r,
    ok: r.semantic.ok && r.untouchedIdentical && patchOk && structuralOk,
    line: `| \`${r.file.name}\` | ${enc} | ${r.blocks} | ${pass(r.semantic.ok)}${r.semantic.ok && r.semantic.markOrderNormalized ? ' ¹' : ''} | ${pass(r.untouchedIdentical)} | ${pass(patchOk)} (${count(edits, (x) => x.outcome === 'patched')}/${edits.length}${count(edits, (x) => x.outcome === 'skipped') ? `, ${count(edits, (x) => x.outcome === 'skipped')} skipped` : ''}) | ${maxLines} | ${pass(structuralOk)}${count(structural, (x) => x.outcome === 'widened') ? ` (${count(structural, (x) => x.outcome === 'widened')} widened)` : ''} | ${r.links} |`,
  };
});

const fallbacks = results.flatMap((r) =>
  r.results
    .filter((x) => x.outcome === 'widened' || x.outcome === 'wholeFile' || x.problems.length > 0)
    .map((x) => `| \`${r.file.name}\` | ${x.op} block ${x.index} (${x.blockType}) | ${x.outcome} | ${x.changedLines} | ${[...x.problems, x.reason].filter(Boolean).join('; ') || '—'} |`),
);
const multiLine = results.flatMap((r) =>
  r.results
    .filter((x) => x.op === 'edit' && x.changedLines > 2)
    .map((x) => `| \`${r.file.name}\` | ${x.index} (${x.blockType}) | ${x.changedLines} |`),
);
const failures = results.filter((r) => !r.semantic.ok).map((r) => `- \`${r.file.name}\`: ${r.semantic.ok ? '' : r.semantic.detail}`);
const allOk = rows.every((x) => x.ok);

const report = `# Markdown round-trip and patch checks

\`npm run corpus:report\` runs the [Markdown checks](../../docs/VISION.md#clarification-1-text-and-document-editing) on the files in \`fixtures/md-corpus/\`. CI runs the same checks in [gates.test.ts](../../scripts/md-corpus/gates.test.ts).

**${allOk ? 'All files passed.' : 'One or more files failed.'}**

## Per file

Each edit appends a word to the first text block or modifies the stored syntax tree of an opaque block. Blocks without editable content are skipped for this check. Separate checks delete each block and insert a paragraph after each block.

| File | Encoding | Blocks | Semantic gate | Untouched save = original bytes | Patch gate (patched/edits) | Max lines changed by one edit | Delete / insert | Links found |
| :--- | :--- | ---: | :--- | :--- | :--- | ---: | :--- | ---: |
${rows.map((x) => x.line).join('\n')}

¹ The comparison treats \`_**a**_\` and \`**_a_**\` as equivalent.

"Lines changed" counts removed plus added lines in the whole file, so a one-line edit is 2.

## Semantic gate failures

${failures.length ? failures.join('\n') : 'None.'}

## Wider patches, whole-file rewrites and failed checks

A widened patch includes a neighboring block. The detail column lists verification errors and reasons for whole-file rewrites.

${fallbacks.length ? `| File | Operation | Outcome | Lines changed | Detail |\n| :--- | :--- | :--- | ---: | :--- |\n${fallbacks.join('\n')}` : 'None.'}

## Edits that changed more than one line

These edits removed and added more than two lines in total.

${multiLine.length ? `| File | Block | Lines changed |\n| :--- | :--- | ---: |\n${multiLine.join('\n')}` : 'None.'}

## Library versions

| Package | Version |
| :--- | :--- |
${LIBRARIES.map((p) => `| \`${p}\` | ${version(p)} |`).join('\n')}
| Node | ${process.version} |

## Notes

${previousNotes()}
`;

writeFileSync(REPORT, report);
console.log(`Wrote ${REPORT}: ${allOk ? 'all gates pass' : 'FAILURES'}`);
