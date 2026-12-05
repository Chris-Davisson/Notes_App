import type { Bundle, BundleFile, BundleRequest } from '../../contracts/context-bundler';
import type { CanvasNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import type { Reference } from '../../contracts/reference-index';
import { parseCanvas } from '../../shared/canvas-format';
import { resolveCanvasTarget } from '../../shared/references/resolve';
import { wsIsWithin } from '../../shared/workspace-path';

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
  workspaceLabel: string;
  caseInsensitive: boolean;
  maxBytes: number;
  now?: () => Date;
}

/** A neighbour gets at least this much text, or is listed as left out. */
const MIN_EXCERPT_BYTES = 1000;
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
  const { scope, unsaved } = request;
  const read = async (path: WsPath): Promise<{ text: string; unsaved: boolean } | null> => {
    if (unsaved[path] !== undefined) return { text: unsaved[path]!, unsaved: true };
    const text = await deps.read(path);
    return text === null ? null : { text, unsaved: false };
  };

  const starts: WsPath[] = [];
  const neighbours = new Set<WsPath>();
  const relations: Relation[] = [];
  const cards: { title: string; text: string }[] = [];
  let what: string;

  if (scope.kind === 'folder') {
    what = `folder \`${scope.path || '/'}\``;
    starts.push(...deps.files().filter((p) => wsIsWithin(p, scope.path, deps.caseInsensitive) && p !== scope.path).sort());
  } else if (scope.kind === 'files') {
    what = scope.paths.map((p) => `\`${p}\``).join(', ');
    starts.push(...scope.paths);
  } else {
    const board = await read(scope.path);
    const parsed = board ? parseCanvas(board.text, { fileRefs: false }) : null;
    if (!parsed?.ok) throw new Error(`Cannot read the board ${scope.path}`);
    const { nodes, edges } = parsed.canvas.data;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const selected = new Set(scope.nodeIds);
    what = `${selected.size} cards on \`${scope.path}\``;
    const name = (n: CanvasNode | undefined, id: string) => {
      if (n?.type === 'file') return `\`${resolveCanvasTarget(n.file) ?? n.file}\``;
      if (n?.type === 'text') return `card "${firstLine(n.text)}"`;
      if (n?.type === 'link') return `link ${n.url}`;
      if (n?.type === 'group') return `group "${typeof n.label === 'string' ? n.label : id}"`;
      return `card ${id}`;
    };
    for (const id of selected) {
      const n = byId.get(id);
      if (n?.type === 'file') {
        const p = resolveCanvasTarget(n.file);
        if (p && !starts.includes(p)) starts.push(p);
      } else if (n?.type === 'text') {
        cards.push({ title: firstLine(n.text), text: n.text });
      }
    }
    for (const e of edges) {
      const a = selected.has(e.fromNode);
      const b = selected.has(e.toNode);
      if (!a && !b) continue;
      const via = `board \`${scope.path}\`${typeof e.label === 'string' && e.label ? `: "${e.label}"` : ''}`;
      relations.push({ from: name(byId.get(e.fromNode), e.fromNode), to: name(byId.get(e.toNode), e.toNode), via });
      // One step out along the board: the other card's file.
      const other = a && b ? null : byId.get(a ? e.toNode : e.fromNode);
      const p = other?.type === 'file' ? resolveCanvasTarget(other.file) : null;
      if (p) neighbours.add(p);
    }
  }

  // One step out along links, for notes and board selections (a folder brings its own files).
  if (scope.kind !== 'folder') {
    for (const path of starts) {
      for (const r of await deps.outgoing(path)) {
        if (r.status !== 'ok' || !r.target || r.target === path) continue;
        relations.push({ from: `\`${path}\``, to: `\`${r.target}\``, via: 'link' });
        neighbours.add(r.target);
      }
      for (const r of await deps.incoming(path)) {
        if (r.source === path) continue;
        // A board showing the file is a relationship, not a neighbour: its JSON is no use to a reader.
        if (r.kind === 'canvasFile') {
          relations.push({ from: `\`${r.source}\``, to: `\`${path}\``, via: 'board card' });
          continue;
        }
        relations.push({ from: `\`${r.source}\``, to: `\`${path}\``, via: 'link' });
        neighbours.add(r.source);
      }
    }
  }
  for (const s of starts) neighbours.delete(s);

  const pieces: Piece[] = [];
  const skipped: WsPath[] = [];
  for (const path of starts) {
    const r = await read(path);
    if (r) pieces.push({ path, role: 'start', text: r.text, unsaved: r.unsaved });
    else skipped.push(path);
  }
  const startBytes = pieces.reduce((n, p) => n + bytes(p.text), 0) + cards.reduce((n, c) => n + bytes(c.text), 0);
  const neighbourPieces: Piece[] = [];
  for (const path of [...neighbours].sort()) {
    const r = await read(path);
    if (r) neighbourPieces.push({ path, role: 'neighbour', text: r.text, unsaved: r.unsaved });
    else skipped.push(path);
  }

  // Neighbours share what the starting files leave of the cap.
  const room = Math.max(0, deps.maxBytes - startBytes);
  const want = neighbourPieces.reduce((n, p) => n + bytes(p.text), 0);
  const files: BundleFile[] = pieces.map((p) => ({ path: p.path, role: p.role, bytes: bytes(p.text), cut: false, unsaved: p.unsaved }));
  const kept: { piece: Piece; text: string; cut: boolean }[] = pieces.map((piece) => ({ piece, text: piece.text, cut: false }));
  const left: WsPath[] = [];
  if (want <= room) {
    for (const piece of neighbourPieces) kept.push({ piece, text: piece.text, cut: false });
  } else {
    const fits = Math.max(0, Math.floor(room / MIN_EXCERPT_BYTES));
    const included = neighbourPieces.slice(0, Math.min(neighbourPieces.length, fits));
    const share = included.length ? Math.floor(room / included.length) : 0;
    for (const piece of included) {
      const cut = bytes(piece.text) > share;
      kept.push({ piece, text: cut ? excerpt(piece.text, share) : piece.text, cut });
    }
    for (const piece of neighbourPieces.slice(included.length)) left.push(piece.path);
  }
  for (const k of kept.slice(pieces.length)) files.push({ path: k.piece.path, role: 'neighbour', bytes: bytes(k.text), cut: k.cut, unsaved: k.piece.unsaved });

  const out: string[] = [];
  out.push('# Context bundle', '');
  out.push(`Workspace: ${deps.workspaceLabel} · ${(deps.now?.() ?? new Date()).toISOString()}`);
  out.push(`Bundled: ${what}`);
  const cutCount = files.filter((f) => f.cut).length;
  out.push(`Files: ${files.length}${cutCount ? ` (${cutCount} cut to excerpts)` : ''}${cards.length ? ` · text cards: ${cards.length}` : ''}`);
  if (left.length) out.push(`Left out (over the size cap): ${left.map((p) => `\`${p}\``).join(', ')}`);
  if (skipped.length) out.push(`Not text, or not readable: ${skipped.map((p) => `\`${p}\``).join(', ')}`);
  const unsavedFiles = files.filter((f) => f.unsaved);
  if (unsavedFiles.length) out.push(`Unsaved edits included: ${unsavedFiles.map((f) => `\`${f.path}\``).join(', ')}`);
  const uniqueRelations = [...new Map(relations.map((r) => [`${r.from}|${r.to}|${r.via}`, r])).values()];
  if (uniqueRelations.length) {
    out.push('', '## Relationships', '');
    for (const r of uniqueRelations) out.push(`- ${r.from} → ${r.to} (${r.via})`);
  }
  if (cards.length) {
    out.push('', '## Text cards', '');
    for (const c of cards) out.push(`<card title="${attr(c.title)}">`, c.text.replace(/\s+$/, ''), '</card>', '');
  }
  out.push('', '## Files', '');
  for (const k of kept) {
    const flags = `${k.cut ? ' cut="true"' : ''}${k.piece.unsaved ? ' unsaved="true"' : ''}`;
    out.push(`<file path="${attr(k.piece.path)}" role="${k.piece.role}"${flags}>`, k.text.replace(/\s+$/, ''), '</file>', '');
  }
  const text = `${out.join('\n').replace(/\n+$/, '')}\n`;
  return { text, files, leftOut: left, cards: cards.length, relationships: uniqueRelations.length, estimatedTokens: Math.ceil(text.length / CHARS_PER_TOKEN) };
}

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const firstLine = (text: string) => (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, TEXT_CARD_TITLE_CHARS);
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** About `max` bytes from the start of `text`, cut at a line end where one is near, marked as cut. */
function excerpt(text: string, max: number): string {
  let head = text.slice(0, max);
  while (head.length && bytes(head) > max) head = head.slice(0, Math.floor(head.length * 0.9));
  const nl = head.lastIndexOf('\n');
  return `${nl > head.length / 2 ? head.slice(0, nl) : head}\n[…cut]`;
}
