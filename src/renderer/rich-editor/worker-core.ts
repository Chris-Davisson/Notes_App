import { Node as PmNode, type Schema } from 'prosemirror-model';
import type { MdOpenResult, MdRoundTrip, MdSession, TextSession } from '../../contracts/md-bridge';
import type { LineEnding } from '../../contracts/paths';
import type { DocJson, RichDocKind, WorkerDoc, WorkerRequest, WorkerResponse, WorkerSave } from '../../contracts/rich-editor';
import { detectEol, mdBridge, schema, textSchema } from '../../shared/md-bridge';

/**
 * Block: rich-editor. The worker's side: md-bridge off the renderer thread (Phase 4 decision 2).
 * One session per view key. A session's `blocks` mirror the view's document,
 * so a save carries only the changed top-level blocks.
 */
interface Session {
  kind: RichDocKind;
  md: MdSession | null;
  txt: TextSession | null;
  /** Gate of the text as last opened or synced; null until asked for. */
  gate: (() => MdRoundTrip) | null;
  blocks: PmNode[];
  /** A whole-file save waiting for `accept`. */
  held: { md: MdSession; text: string } | null;
}

const sessions = new Map<string, Session>();
const OK: MdRoundTrip = { ok: true, markOrderNormalized: false };

const schemaOf = (kind: RichDocKind): Schema => (kind === 'md' ? schema : textSchema);
const children = (doc: PmNode): PmNode[] => {
  const out: PmNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
};

function openSession(kind: RichDocKind, text: string, eol: LineEnding): {
  session: Session;
  doc: WorkerDoc;
} {
  if (kind === 'txt') {
    const r = mdBridge.loadText(text);
    return {
      session: { kind, md: null, txt: r.session, gate: () => OK, blocks: children(r.doc), held: null },
      doc: { doc: r.doc.toJSON() as DocJson, frontmatter: null, definitions: {} },
    };
  }
  const r: MdOpenResult = mdBridge.open({ text, eol: eol === 'none' ? detectEol(text) : eol });
  return {
    session: { kind, md: r.session, txt: null, gate: r.gate, blocks: children(r.doc), held: null },
    doc: { doc: r.doc.toJSON() as DocJson, frontmatter: r.frontmatter, definitions: r.definitions },
  };
}

function save(s: Session, splice: { from: number; to: number; nodes: DocJson[] }): WorkerSave {
  const sch = schemaOf(s.kind);
  const nodes = splice.nodes.map((json) => PmNode.fromJSON(sch, json));
  s.blocks.splice(splice.from, splice.to - splice.from, ...nodes);
  const doc = sch.topNodeType.create(null, s.blocks);
  s.held = null;
  if (s.kind === 'txt') {
    const r = mdBridge.saveText(s.txt!, doc);
    s.txt = r.session;
    return { mode: r.mode === 'unchanged' ? 'unchanged' : 'blocks', text: r.text };
  }
  const r = mdBridge.save(s.md!, doc);
  if (r.mode === 'wholeFile') {
    s.held = { md: r.session, text: r.text };
    return { mode: 'wholeFile', text: r.text, reason: r.reason };
  }
  s.md = r.session;
  return { mode: r.mode, text: r.text };
}

/** Answers one request. Pure apart from the session map, so tests drive it without a worker. */
export function handle(req: WorkerRequest): WorkerResponse {
  const { id } = req;
  if (req.op === 'open') {
    const { session, doc } = openSession(req.kind, req.text, req.eol);
    sessions.set(req.key, session);
    return { id, ok: true, op: 'open', ...doc };
  }
  if (req.op === 'parse') {
    return { id, ok: true, op: 'parse', doc: mdBridge.open({ text: req.text, eol: detectEol(req.text) }).doc.toJSON() as DocJson };
  }
  if (req.op === 'close') {
    sessions.delete(req.key);
    return { id, ok: true, op: 'close' };
  }
  const s = sessions.get(req.key);
  if (!s) throw new Error(`no session ${req.key}`);
  switch (req.op) {
    case 'gate':
      return { id, ok: true, op: 'gate', roundTrip: s.gate ? s.gate() : OK };
    case 'save':
      return { id, ok: true, op: 'save', save: save(s, req.splice) };
    case 'accept':
      if (s.held) {
        s.md = s.held.md;
        s.held = null;
      }
      return { id, ok: true, op: 'accept' };
    case 'sync': {
      const { session, doc } = openSession(s.kind, req.text, req.eol);
      sessions.set(req.key, session);
      return { id, ok: true, op: 'sync', ...doc, roundTrip: session.gate ? session.gate() : OK };
    }
  }
}

/** For tests. */
export function resetSessions(): void {
  sessions.clear();
}

/** A request as the worker answers it, errors included. */
export function answer(req: WorkerRequest): WorkerResponse {
  try {
    return handle(req);
  } catch (error) {
    return { id: req.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
