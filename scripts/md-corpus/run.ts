import type { Node as PmNode } from 'prosemirror-model';
import type { MdLoadResult, MdRoundTrip, MdSaveResult } from '../../src/contracts';
import { mdBridge, schema } from '../../src/shared/md-bridge';
import { type CorpusFile, encode } from './corpus';
import { EDIT_SUFFIX, editBlock, insertedParagraph } from './edit';

export type Operation = 'edit' | 'delete' | 'insert';

export interface BlockResult {
  op: Operation;
  index: number;
  blockType: string;
  /**
   * `patched`: only the block's own range changed. `widened`: the block and one neighbour each side were
   * re-serialized. `wholeFile`: reported fallback. `skipped`: nothing to edit.
   */
  outcome: 'patched' | 'widened' | 'wholeFile' | 'skipped';
  /** Problems the checks found. Empty means the operation passed. */
  problems: string[];
  /** Lines removed plus lines added, across the whole file. */
  changedLines: number;
  reason?: string;
}

export interface FileResult {
  file: CorpusFile;
  blocks: number;
  semantic: MdRoundTrip;
  /** Load then save with no edit writes the original bytes. */
  untouchedIdentical: boolean;
  results: BlockResult[];
  links: number;
}

export function runFile(file: CorpusFile): FileResult {
  const loaded = mdBridge.load({ text: file.text, eol: file.eol });
  const unchanged = mdBridge.save(loaded.session, loaded.doc);
  const results: BlockResult[] = [];
  const nodes = children(loaded.doc);
  nodes.forEach((node, i) => {
    results.push(check(file, loaded, 'edit', i, node));
    results.push(check(file, loaded, 'delete', i, node));
    results.push(check(file, loaded, 'insert', i, node));
  });
  return {
    file,
    blocks: nodes.length,
    semantic: loaded.roundTrip,
    untouchedIdentical: unchanged.mode === 'unchanged' && encode(unchanged.text, file.bom).equals(file.bytes),
    results,
    links: loaded.links.length,
  };
}

function children(doc: PmNode): PmNode[] {
  const out: PmNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
}

function check(file: CorpusFile, loaded: MdLoadResult, op: Operation, index: number, node: PmNode): BlockResult {
  const base = { op, index, blockType: blockType(node) };
  const nodes = children(loaded.doc);
  let next: PmNode[];
  if (op === 'edit') {
    const edited = editBlock(node);
    if (!edited) return { ...base, outcome: 'skipped', problems: [], changedLines: 0 };
    next = nodes.map((n, i) => (i === index ? edited : n));
  } else if (op === 'delete') {
    next = nodes.filter((_, i) => i !== index);
  } else {
    next = [...nodes.slice(0, index + 1), insertedParagraph(), ...nodes.slice(index + 1)];
  }
  const result = mdBridge.save(loaded.session, schema.nodes.doc.create(null, next));
  const problems: string[] = [];
  const text = file.text;
  let widened = false;

  if (result.mode === 'unchanged') problems.push('save reported no change');
  if (result.mode === 'blocks') {
    const allowed = allowedRanges(loaded, op, index);
    const blocks = loaded.session.blocks;
    const lo = blocks[Math.max(0, index - 1)]!.start;
    const hi = blocks[Math.min(blocks.length - 1, index + 1)]!.end;
    const inside = (r: { start: number; end: number }) => allowed.some((a) => r.start >= a.start && r.end <= a.end);
    if (result.replaced.every(inside)) {
      // Patched in place. Item-level patches replace sub-ranges of the block.
    } else if (result.replaced.every((r) => r.start >= lo && r.end <= hi)) widened = true;
    else problems.push(`replaced ${JSON.stringify(result.replaced)}, beyond the block's neighbours`);
    const first = Math.min(...result.replaced.map((r) => r.start));
    const last = Math.max(...result.replaced.map((r) => r.end));
    if (!result.text.startsWith(text.slice(0, first))) problems.push('bytes before the change moved');
    if (!result.text.endsWith(text.slice(last))) problems.push('bytes after the change moved');
  }
  problems.push(...reloadProblems(result, nodes, op, index, defines(node)));
  return {
    ...base,
    outcome: result.mode === 'wholeFile' ? 'wholeFile' : widened ? 'widened' : 'patched',
    problems,
    changedLines: lineDiff(text, result.text),
    ...(result.mode === 'wholeFile' ? { reason: result.reason } : {}),
  };
}

/** Ranges an operation on block `index` may replace: the block itself, or the block plus one adjoining gap. */
function allowedRanges(loaded: MdLoadResult, op: Operation, index: number) {
  const blocks = loaded.session.blocks;
  const b = blocks[index]!;
  if (op === 'edit') return [b];
  if (op === 'insert') return [{ start: b.end, end: b.end }];
  const out = [];
  if (index > 0) out.push({ start: blocks[index - 1]!.end, end: b.end });
  if (index < blocks.length - 1) out.push({ start: b.start, end: blocks[index + 1]!.start });
  return out.length ? out : [b];
}

/** Reload the saved text: every untouched block must come back equal, and the change must be there. */
function reloadProblems(result: MdSaveResult, before: PmNode[], op: Operation, index: number, definition: boolean): string[] {
  const reloaded = mdBridge.load({ text: result.text, eol: result.session.eol });
  const problems: string[] = [];
  if (!reloaded.roundTrip.ok) problems.push(`saved file fails its own round trip: ${reloaded.roundTrip.detail}`);
  const after = children(reloaded.doc);
  const expected = before.length + (op === 'insert' ? 1 : op === 'delete' ? -1 : 0);
  if (after.length !== expected) return [...problems, `block count ${before.length} → ${after.length}, expected ${expected}`];
  before.forEach((node, i) => {
    if (i === index && op !== 'insert') return;
    const j = i > index && op === 'delete' ? i - 1 : i > index && op === 'insert' ? i + 1 : i;
    // Deleting a definition rightly turns references to it back into text.
    if (!after[j]!.eq(node) && !(op === 'delete' && definition)) problems.push(`untouched block ${i} changed after reload`);
  });
  if (op === 'edit' && !JSON.stringify(after[index]!.toJSON()).includes(EDIT_SUFFIX.trim())) problems.push('edit missing after reload');
  if (op === 'insert' && after[index + 1]!.textContent !== insertedParagraph().textContent) problems.push('insert missing after reload');
  return problems;
}

function defines(node: PmNode): boolean {
  return node.type.name === 'rawBlock' && (node.attrs.kind === 'definition' || node.attrs.kind === 'footnoteDefinition');
}

function blockType(node: PmNode): string {
  return node.type.name === 'rawBlock' ? `raw:${String(node.attrs.kind)}` : node.type.name;
}

/** Lines removed plus lines added (LCS over lines). */
export function lineDiff(a: string, b: string): number {
  const x = a.split(/\r?\n/);
  const y = b.split(/\r?\n/);
  let pre = 0;
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
  let suf = 0;
  while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
  const xs = x.slice(pre, x.length - suf);
  const ys = y.slice(pre, y.length - suf);
  const row = new Array<number>(ys.length + 1).fill(0);
  for (let i = xs.length - 1; i >= 0; i--) {
    let diag = 0;
    for (let j = ys.length - 1; j >= 0; j--) {
      const tmp = row[j]!;
      row[j] = xs[i] === ys[j] ? diag + 1 : Math.max(row[j]!, row[j + 1]!);
      diag = tmp;
    }
  }
  return xs.length + ys.length - 2 * row[0]!;
}
