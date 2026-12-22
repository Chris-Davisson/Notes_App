import type { Bundle, BundleFile, BundleRequest } from '../../contracts/context-bundler';
import type { CanvasNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import type { Reference } from '../../contracts/reference-index';
import { parseCanvas } from '../../shared/canvas-format';
import { resolveCanvasTarget } from '../../shared/references/resolve';
import { sourceType } from '../../shared/references/scan';
import { wsIsWithin } from '../../shared/workspace-path';
import { bundleSources } from './sources';

/**
 * Block: context-bundler (main). One Markdown document for an LLM (VISION
 * Clarification 5; Phase 6 decisions 8–11): a header, the relationships, then
 * each file whole in a `<file>` block. Neighbours (one step out, by link or
 * board edge) are cut to excerpts once the bundle would pass `maxBytes`; the
 * starting files stay whole.
 */
export interface BundlerDeps {
  /** A file's text from disk, or null (binary, gone, over the size limit). */
  read(path: WsPath): Promise<string | null>;
  incoming(path: WsPath): Promise<Reference[]>;
  outgoing(path: WsPath): Promise<Reference[]>;
  /** Every file in the workspace. */
  files(): WsPath[];
  /** Limit generated paths and reads without changing how ambiguous links resolve. */
  allowPath?(path: WsPath): boolean;
  workspaceLabel: string;
  caseInsensitive: boolean;
  maxBytes: number;
  now?: () => Date;
}

/** Initial allocation per linked file before counting the generated Markdown. */
const EXCERPT_ALLOCATION_BYTES = 1000;
const CUT_MARKER = '\n[…cut]';
const CHARS_PER_TOKEN = 4;
const TEXT_CARD_TITLE_CHARS = 60;

interface Relation {
  from: string;
  to: string;
  via: string;
}

interface Piece {
  path: WsPath;
  role: 'start' | 'neighbour';
  text: string;
  unsaved: boolean;
}

export async function buildBundle(request: BundleRequest, deps: BundlerDeps): Promise<Bundle> {
  const { scope } = request;
  const { files: paths, canonical, allowed, read, outgoing, incoming, cardLinks } = bundleSources(request, deps);
  const expand = scope.kind !== 'folder' && request.includeNeighbours !== false;
  const starts = new Set<WsPath>();
  const neighbours = new Set<WsPath>();
  const relations: Relation[] = [];
  const cards: { title: string; text: string }[] = [];
  let unsavedBoard: WsPath | null = null;
  let what: string;

  if (scope.kind === 'folder') {
    what = `folder \`${scope.path || '/'}\``;
    for (const p of paths.filter((p) => allowed(p) && wsIsWithin(p, scope.path, deps.caseInsensitive) && p !== scope.path).sort()) {
      starts.add(canonical(p));
    }
  } else if (scope.kind === 'files') {
    for (const path of scope.paths) if (allowed(path)) starts.add(canonical(path));
    what = [...starts].map((p) => `\`${p}\``).join(', ') || 'No files selected';
  } else {
    const board = await read(scope.path);
    const parsed = board ? parseCanvas(board.text, { fileRefs: false }) : null;
    if (!parsed?.ok) throw new Error(`Cannot read the board ${scope.path}`);
    if (board?.unsaved) unsavedBoard = scope.path;
    const { nodes, edges } = parsed.canvas.data;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const fileOf = (node: CanvasNode | undefined) => {
      const path = node?.type === 'file' ? resolveCanvasTarget(node.file) : null;
      return path && canonical(path);
    };
    const includeNode = (id: string) => {
      const node = byId.get(id);
      const file = fileOf(node);
      return !!node && (node.type !== 'file' || (!!file && allowed(file)));
    };
    const selected = new Set(scope.nodeIds.filter(includeNode));
    what = `${selected.size} cards on \`${scope.path}\``;
    const name = (n: CanvasNode | undefined, id: string) => {
      if (n?.type === 'file') return `\`${fileOf(n)}\``;
      if (n?.type === 'text') return `card "${firstLine(n.text)}"`;
      if (n?.type === 'link') return `link ${n.url}`;
      if (n?.type === 'group') return `group "${typeof n.label === 'string' ? n.label : id}"`;
      return `card ${id}`;
    };
    for (const id of selected) {
      const node = byId.get(id)!;
      const file = fileOf(node);
      if (file) starts.add(file);
      if (node.type !== 'text') continue;
      cards.push({ title: firstLine(node.text), text: node.text });
      if (!expand) continue;
      for (const target of cardLinks(scope.path, node.text)) {
        if (target === canonical(scope.path)) continue;
        relations.push({ from: name(node, id), to: `\`${target}\``, via: 'link' });
        neighbours.add(target);
      }
    }
    for (const e of edges) {
      const a = selected.has(e.fromNode);
      const b = selected.has(e.toNode);
      if ((!a && !b) || (!expand && !(a && b)) || !includeNode(e.fromNode) || !includeNode(e.toNode)) continue;
      const via = `board \`${scope.path}\`${typeof e.label === 'string' && e.label ? `: "${e.label}"` : ''}`;
      relations.push({ from: name(byId.get(e.fromNode), e.fromNode), to: name(byId.get(e.toNode), e.toNode), via });
      const other = fileOf(byId.get(a ? e.toNode : e.fromNode));
      if (other) neighbours.add(other);
    }
  }

  const pieces: Piece[] = [];
  const skipped: WsPath[] = [];
  for (const path of starts) {
    const r = await read(path);
    if (!r) {
      skipped.push(path);
      continue;
    }
    pieces.push({ path, role: 'start', ...r });
    if (!expand) continue;
    for (const target of await outgoing(path, r.text)) {
      if (target === path) continue;
      relations.push({ from: `\`${path}\``, to: `\`${target}\``, via: 'link' });
      neighbours.add(target);
    }
    for (const source of await incoming(path)) {
      if (source === path || (scope.kind === 'board' && source === canonical(scope.path))) continue;
      // Show the relationship without adding the entire board's JSON.
      const board = sourceType(source) === 'canvas';
      relations.push({ from: `\`${source}\``, to: `\`${path}\``, via: board ? 'board card' : 'link' });
      if (!board) neighbours.add(source);
    }
  }
  for (const s of starts) neighbours.delete(s);
  const startBytes = pieces.reduce((n, p) => n + bytes(p.text), 0) + cards.reduce((n, c) => n + bytes(c.text), 0);
  const neighbourPieces: Piece[] = [];
  for (const path of [...neighbours].sort()) {
    const r = await read(path);
    if (r) neighbourPieces.push({ path, role: 'neighbour', text: r.text, unsaved: r.unsaved });
    else skipped.push(path);
  }

  const uniqueRelations = [...new Map(relations.map((r) => [JSON.stringify(r), r])).values()];
  const when = (deps.now?.() ?? new Date()).toISOString();
  const want = neighbourPieces.reduce((n, p) => n + bytes(p.text), 0);
  const available = Math.max(0, deps.maxBytes - startBytes);
  const selected = want <= available ? neighbourPieces.length : Math.floor(available / EXCERPT_ALLOCATION_BYTES);

  // Count the actual clipboard text. Headers, relationships, flags and omitted
  // names vary with the selection, so reduce only the linked payload if needed.
  function pack(room: number): Bundle {
    const count = want <= room ? selected : Math.min(selected, Math.floor(room / (bytes(CUT_MARKER) + 1)));
    const included = neighbourPieces.slice(0, count);
    const leftOut = neighbourPieces.slice(included.length).map((p) => p.path);
    const share = included.length && want > room ? Math.floor(room / included.length) : Infinity;
    const files: BundleFile[] = [];
    const blocks: string[] = [];
    for (const p of [...pieces, ...included]) {
      const cut = p.role === 'neighbour' && bytes(p.text) > share;
      const body = cut ? excerpt(p.text, share) : p.text;
      files.push({ path: p.path, role: p.role, bytes: bytes(body), cut, unsaved: p.unsaved });
      const flags = `${cut ? ' cut="true"' : ''}${p.unsaved ? ' unsaved="true"' : ''}`;
      blocks.push(`<file path="${attr(p.path)}" role="${p.role}"${flags}>`, body, '</file>', '');
    }
    const out = ['# Context bundle', '', `Workspace: ${deps.workspaceLabel} · ${when}`, `Bundled: ${what}`];
    const cutCount = files.filter((f) => f.cut).length;
    out.push(`Files: ${files.length}${cutCount ? ` (${cutCount} cut to excerpts)` : ''}${cards.length ? ` · text cards: ${cards.length}` : ''}`);
    if (leftOut.length) out.push(`Left out (over the size cap): ${leftOut.map((p) => `\`${p}\``).join(', ')}`);
    if (skipped.length) out.push(`Not text, or not readable: ${skipped.map((p) => `\`${p}\``).join(', ')}`);
    const unsavedFiles = files.filter((f) => f.unsaved).map((f) => f.path);
    if (unsavedBoard && !unsavedFiles.includes(unsavedBoard)) unsavedFiles.push(unsavedBoard);
    if (unsavedFiles.length) out.push(`Unsaved edits included: ${unsavedFiles.map((p) => `\`${p}\``).join(', ')}`);
    if (uniqueRelations.length) {
      out.push('', '## Relationships', '');
      for (const r of uniqueRelations) out.push(`- ${r.from} → ${r.to} (${r.via})`);
    }
    if (cards.length) {
      out.push('', '## Text cards', '');
      for (const c of cards) out.push(`<card title="${attr(c.title)}">`, c.text, '</card>', '');
    }
    out.push('', '## Files', '');
    const text = out.concat(blocks).join('\n');
    const size = bytes(text);
    return {
      text, files, leftOut, skipped, bytes: size, overBudget: size > deps.maxBytes,
      cards: cards.length, relationships: uniqueRelations.length, estimatedTokens: Math.ceil(text.length / CHARS_PER_TOKEN),
    };
  }

  let room = available;
  let bundle = pack(room);
  while (bundle.overBudget && bundle.files.length > pieces.length && room > 0) {
    const payload = bundle.files.slice(pieces.length).reduce((n, f) => n + f.bytes, 0);
    room = Math.max(0, payload - (bundle.bytes - deps.maxBytes));
    bundle = pack(room);
  }
  return bundle;
}

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
function firstLine(text: string): string {
  const line = text.trimStart().split('\n', 1)[0] ?? '';
  // One Unicode code point can take two UTF-16 code units.
  return Array.from(line.slice(0, TEXT_CARD_TITLE_CHARS * 2)).slice(0, TEXT_CARD_TITLE_CHARS).join('').trimEnd();
}
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** About `max` bytes from the start of `text`, cut at a line end where one is near, marked as cut. */
function excerpt(text: string, max: number): string {
  const raw = Buffer.from(text, 'utf8');
  let end = Math.max(0, max - bytes(CUT_MARKER));
  // Do not split the UTF-8 encoding of the last character.
  while (end > 0 && (raw[end]! & 0xc0) === 0x80) end--;
  const head = raw.toString('utf8', 0, end);
  const nl = head.lastIndexOf('\n');
  return (nl > head.length / 2 ? head.slice(0, nl) : head) + CUT_MARKER;
}
