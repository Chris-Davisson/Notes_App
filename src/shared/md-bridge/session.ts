import type { List, Root, RootContent, Table } from 'mdast';
import type { Node as PmNode } from 'prosemirror-model';
import type {
  LineEnding,
  MdDefinition,
  MdFrontmatter,
  MdLoadResult,
  MdOpenResult,
  MdRoundTrip,
  MdSaveResult,
  MdSession,
  MdSource,
  SourceRange,
} from '../../contracts';
import { compareMdast } from './compare';
import { blockToMdast } from './from-schema';
import { extractLinksFrom } from './links';
import { patchList, patchTable, type Replacement } from './item-patch';
import { parseMarkdown } from './parse';
import { schema } from './schema';
import { serializeBlocks } from './stringify';
import { DEFAULT_STYLE, type MdStyle, resolveStyle, sniffStyle } from './style';
import { blockToPm } from './to-schema';

interface Block extends SourceRange {
  node: PmNode;
  mdast: RootContent;
}

class Session implements MdSession {
  declare readonly __brand: 'MdSession';
  readonly blocks: readonly SourceRange[];
  /** Line ending for re-serialized text: the file's majority. */
  readonly lineEnding: '\n' | '\r\n';
  constructor(
    readonly text: string,
    readonly eol: LineEnding,
    readonly style: MdStyle,
    readonly frontmatter: MdFrontmatter | null,
    readonly blockNodes: readonly Block[],
  ) {
    this.blocks = blockNodes.map(({ start, end }) => ({ start, end }));
    this.lineEnding = countEol(text).crlf > countEol(text).lf ? '\r\n' : '\n';
  }
}

function countEol(text: string): { crlf: number; lf: number } {
  const crlf = text.split('\r\n').length - 1;
  return { crlf, lf: text.split('\n').length - 1 - crlf };
}

export function detectEol(text: string): LineEnding {
  const { crlf, lf } = countEol(text);
  if (crlf === 0 && lf === 0) return 'none';
  if (crlf === 0) return 'lf';
  return lf === 0 ? 'crlf' : 'mixed';
}

function rangeOf(node: { position?: RootContent['position'] }): SourceRange {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) throw new Error('md-bridge: parser produced a node without offsets');
  return { start, end };
}

function frontmatterOf(root: Root): MdFrontmatter | null {
  const first = root.children[0] as { type: string; value?: string; position?: RootContent['position'] } | undefined;
  if (!first || (first.type !== 'yaml' && first.type !== 'toml')) return null;
  return { format: first.type, value: first.value ?? '', range: rangeOf(first) };
}

function definitionsOf(root: Root): Record<string, MdDefinition> {
  const out: Record<string, MdDefinition> = {};
  const visit = (node: { type: string; children?: unknown[] }) => {
    if (node.type === 'definition') {
      const d = node as unknown as { identifier: string; url: string; title?: string | null };
      out[d.identifier] ??= { url: d.url, title: d.title ?? null };
    }
    node.children?.forEach((c) => visit(c as typeof node));
  };
  visit(root);
  return out;
}

interface Built {
  session: Session;
  root: Root;
  doc: PmNode;
}

function build(text: string, eol: LineEnding): Built {
  const root = parseMarkdown(text);
  const frontmatter = frontmatterOf(root);
  const body = frontmatter ? root.children.slice(1) : root.children;
  const nodes = body.map((n) => blockToPm(n, text));
  const doc = schema.nodes.doc.create(null, nodes);
  const blocks = body.map((mdast, i) => ({ ...rangeOf(mdast), node: nodes[i]!, mdast }));
  const style = resolveStyle(DEFAULT_STYLE, sniffStyle(body, text));
  return { session: new Session(text, eol, style, frontmatter, blocks), root, doc };
}

/** Parse → schema → mdast → serialize → parse, compared ignoring positions (VISION Clarification 1). */
export function semanticGate(text: string): MdRoundTrip {
  return gate(build(text, detectEol(text)));
}

function gate({ session, root, doc }: Built): MdRoundTrip {
  try {
    doc.check();
    const r = compareMdast(root, parseMarkdown(fullText(session, topLevel(doc))));
    return r.equal ? { ok: true, markOrderNormalized: r.markOrderNormalized } : { ok: false, detail: r.detail };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export function load(source: MdSource): MdLoadResult {
  const { gate: check, ...rest } = open(source);
  return { ...rest, roundTrip: check() };
}

/** `load` with the gate deferred until asked for (Phase 4 decision 3). */
export function open(source: MdSource): MdOpenResult {
  const built = build(source.text, source.eol);
  let roundTrip: MdRoundTrip | null = null;
  return {
    session: built.session,
    doc: built.doc,
    frontmatter: built.session.frontmatter,
    definitions: definitionsOf(built.root),
    links: extractLinksFrom(built.root, source.text),
    gate: () => (roundTrip ??= gate(built)),
  };
}

function topLevel(doc: PmNode): PmNode[] {
  const out: PmNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
}

/** Whole-file serialization: frontmatter and the text around the body kept, every block re-serialized. */
function fullText(s: Session, nodes: PmNode[]): string {
  const eol = s.lineEnding;
  const fmEnd = s.frontmatter?.range.end ?? 0;
  if (nodes.length === 0) return s.text.slice(0, fmEnd) + (s.frontmatter ? eol : '');
  const first = s.blockNodes[0];
  const last = s.blockNodes[s.blockNodes.length - 1];
  const lead = first ? s.text.slice(0, first.start) : s.frontmatter ? s.text.slice(0, fmEnd) + eol + eol : '';
  const trail = last ? s.text.slice(last.end) : eol;
  return lead + serializeBlocks(nodes.map(blockToMdast), s.style, eol) + trail;
}

/** Old blocks [from, to) replaced by new top-level nodes [newFrom, newTo). */
interface Change {
  from: number;
  to: number;
  newFrom: number;
  newTo: number;
}

/** Aligns old and new top-level nodes by longest common subsequence of equal nodes. */
function diffBlocks(a: readonly PmNode[], b: readonly PmNode[]): Change[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre]!.eq(b[pre]!)) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf]!.eq(b[b.length - 1 - suf]!)) suf++;
  const x = a.slice(pre, a.length - suf);
  const y = b.slice(pre, b.length - suf);
  const lcs: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i]![j] = x[i]!.eq(y[j]!) ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const changes: Change[] = [];
  let open: Change | null = null;
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i]!.eq(y[j]!)) {
      if (open) changes.push(open);
      open = null;
      i++;
      j++;
      continue;
    }
    open ??= { from: pre + i, to: pre + i, newFrom: pre + j, newTo: pre + j };
    if (j < y.length && (i === x.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) open.newTo = pre + ++j;
    else open.to = pre + ++i;
  }
  if (open) changes.push(open);
  return changes;
}

/** Each change grown by unchanged neighbours before and after it, overlapping changes merged. */
function widen(changes: Change[], oldCount: number, newCount: number, before: number, after: number): Change[] {
  const out: Change[] = [];
  for (const c of changes) {
    const w = {
      from: Math.max(0, c.from - before),
      to: Math.min(oldCount, c.to + after),
      newFrom: Math.max(0, c.newFrom - before),
      newTo: Math.min(newCount, c.newTo + after),
    };
    const last = out[out.length - 1];
    if (last && last.to >= w.from) Object.assign(last, { to: w.to, newTo: w.newTo });
    else out.push(w);
  }
  return out;
}

const newlines = (text: string) => text.split('\n').length - 1;

/** A way to try a patch. `variant` swaps bullet and ordered delimiters so a rewritten list cannot merge with a neighbour. */
interface Attempt {
  changes: Change[];
  variant: 0 | 1 | 2 | 3;
  itemLevel: boolean;
}

function styleFor(s: Session, c: Change, variant: Attempt['variant']): MdStyle {
  const own = sniffStyle(
    s.blockNodes.slice(c.from, c.to).map((b) => b.mdast),
    s.text,
  );
  const style = resolveStyle(s.style, own);
  if (variant & 1) style.bullet = style.bullet === '-' ? '*' : '-';
  if (variant & 2) style.bulletOrdered = style.bulletOrdered === '.' ? ')' : '.';
  return resolveStyle(style);
}

function replacementsFor(s: Session, c: Change, newNodes: PmNode[], a: Attempt): Replacement[] {
  const blocks = s.blockNodes;
  const eol = s.lineEnding;
  const style = styleFor(s, c, a.variant);
  const nodes = newNodes.slice(c.newFrom, c.newTo);
  const old = blocks[c.from];

  if (a.itemLevel && c.to - c.from === 1 && nodes.length === 1 && old) {
    const ctx = { source: s.text, style, eol };
    const parts =
      old.mdast.type === 'list'
        ? patchList(old.node, nodes[0]!, old.mdast as List, ctx)
        : old.mdast.type === 'table'
          ? patchTable(old.node, nodes[0]!, old.mdast as Table, ctx)
          : null;
    if (parts) return parts;
  }

  const md = nodes.length ? serializeBlocks(nodes.map(blockToMdast), style, eol) : '';
  const prev = blocks[c.from - 1];
  const next = blocks[c.to];
  if (c.from < c.to) {
    let start = blocks[c.from]!.start;
    let end = blocks[c.to - 1]!.end;
    if (!md) {
      // Deleting blocks also deletes one of the two gaps around them; keep the one with more blank lines.
      const gapBefore = prev ? s.text.slice(prev.end, start) : '';
      const gapAfter = next ? s.text.slice(end, next.start) : '';
      if (prev && (!next || newlines(gapBefore) < newlines(gapAfter))) start = prev.end;
      else if (next) end = next.start;
    }
    return [{ start, end, text: md }];
  }
  if (prev) {
    const tail = next && newlines(s.text.slice(prev.end, next.start)) < 2 ? eol : '';
    return [{ start: prev.end, end: prev.end, text: eol + eol + md + tail }];
  }
  if (next) return [{ start: next.start, end: next.start, text: md + eol + eol }];
  return [{ start: 0, end: s.text.length, text: fullText(s, nodes) }];
}

function apply(text: string, replacements: Replacement[]): string {
  let out = '';
  let cursor = 0;
  for (const r of [...replacements].sort((x, y) => x.start - y.start)) {
    out += text.slice(cursor, r.start) + r.text;
    cursor = r.end;
  }
  return out + text.slice(cursor);
}

export function save(session: MdSession, doc: PmNode): MdSaveResult {
  if (!(session instanceof Session)) throw new Error('md-bridge: save needs a session returned by load');
  const s = session;
  const oldNodes = s.blockNodes.map((b) => b.node);
  const newNodes = topLevel(doc);
  const exact = diffBlocks(oldNodes, newNodes);
  if (exact.length === 0) return { mode: 'unchanged', text: s.text, session: s };

  // Smallest patch first: changed list items or table rows, then changed blocks, then blocks plus a
  // neighbour. Within a tier the cheapest patch that parses back to the document wins.
  const n = [oldNodes.length, newNodes.length] as const;
  const variants = [0, 1, 2, 3] as const;
  const tiers: Attempt[][] = [
    [{ changes: exact, variant: 0, itemLevel: true }],
    variants.map((variant) => ({ changes: exact, variant, itemLevel: false })),
    [widen(exact, ...n, 1, 0), widen(exact, ...n, 0, 1)].flatMap((changes) =>
      variants.map((variant) => ({ changes, variant, itemLevel: false })),
    ),
    variants.map((variant) => ({ changes: widen(exact, ...n, 1, 1), variant, itemLevel: false })),
  ];

  const expected = parseMarkdown(fullText(s, newNodes));
  let detail = '';
  for (const tier of tiers) {
    let best: { text: string; replacements: Replacement[]; cost: number } | null = null;
    const settled = new Set<Change[]>();
    for (const attempt of tier) {
      // The file's own style (variant 0) wins whenever it works; the others exist only for list merges.
      if (settled.has(attempt.changes)) continue;
      const replacements = attempt.changes.flatMap((c) => replacementsFor(s, c, newNodes, attempt));
      const text = apply(s.text, replacements);
      const check = compareMdast(expected, parseMarkdown(text));
      if (!check.equal) {
        detail ||= check.detail;
        continue;
      }
      const cost = replacements.reduce((sum, r) => sum + (r.end - r.start) + r.text.length, 0);
      if (!best || cost < best.cost) best = { text, replacements, cost };
      if (attempt.variant === 0) settled.add(attempt.changes);
    }
    if (best) {
      const replaced = best.replacements.map(({ start, end }) => ({ start, end }));
      return { mode: 'blocks', text: best.text, session: reload(s, best.text), replaced };
    }
  }
  const text = fullText(s, newNodes);
  return { mode: 'wholeFile', text, session: reload(s, text), reason: `no block patch parses back to the document: ${detail}` };
}

function reload(s: Session, text: string): Session {
  const eol = detectEol(text);
  return build(text, eol === 'none' ? s.eol : eol).session;
}
