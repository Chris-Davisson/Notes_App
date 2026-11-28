import { describe, expect, it } from 'vitest';
import { corpusFiles } from './corpus';
import { runFile } from './run';

/**
 * Spike S gates over fixtures/md-corpus (VISION Clarification 1). The corpus is
 * Phase 4's regression suite: every file must pass on every run.
 */
describe.each(corpusFiles().map((f) => [f.name, f] as const))('%s', (_name, file) => {
  const result = runFile(file);

  it('semantic gate: parse → schema → serialize → parse is structurally equal', () => {
    expect(result.semantic).toMatchObject({ ok: true });
  });

  it('open and save without edits writes the original bytes', () => {
    expect(result.untouchedIdentical).toBe(true);
  });

  it('patch gate: editing each top-level block changes only that block', () => {
    const edits = result.results.filter((r) => r.op === 'edit');
    expect(edits.flatMap((r) => r.problems.map((p) => `block ${r.index} (${r.blockType}): ${p}`))).toEqual([]);
    expect(edits.filter((r) => r.outcome === 'widened' || r.outcome === 'wholeFile')).toEqual([]);
  });

  it('deleting or inserting a block keeps every other block intact', () => {
    const structural = result.results.filter((r) => r.op !== 'edit');
    expect(structural.flatMap((r) => r.problems.map((p) => `${r.op} ${r.index} (${r.blockType}): ${p}`))).toEqual([]);
  });
});
