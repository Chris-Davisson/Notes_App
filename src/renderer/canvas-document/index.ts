import { editorHistory, historySlot } from '../buffer-store/editor-history';
import type { BufferStore, FileBuffer } from '../../contracts/buffer-store';
import type { CanvasCommand, CanvasData, CanvasDocument, CanvasDocumentSnapshot, CanvasEdge, CanvasNode } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import { DEFAULT_CANVAS_FORMAT, isEdge, isNode, parseCanvas, serializeCanvas, type CanvasFormat } from '../../shared/canvas-format';

/**
 * Block: canvas-document (renderer). A board on top of a buffer-store text
 * buffer (VISION Clarifications 5 and 8).
 *
 * The file's own objects are the model: `root` keeps every field in file
 * order, and `nodes`/`edges` keep entries this app cannot read (an agent's
 * malformed node) in place. A command becomes a list of array steps (set,
 * insert, remove) on those lists; its undo is the inverse steps in reverse.
 * Unchanged nodes keep their object identity, so a view can memoize on them.
 */
type ListName = 'nodes' | 'edges';
type Step =
  | { list: ListName; op: 'set'; index: number; value: unknown; old: unknown }
  | { list: ListName; op: 'insert'; index: number; value: unknown }
  | { list: ListName; op: 'remove'; index: number; value: unknown };

interface UndoEntry {
  bytes: number;
  steps: Step[];
  merge?: string;
}

const spatialHistory = historySlot<{ undoStack: UndoEntry[]; redoStack: UndoEntry[]; bytes: number }>('canvas');

interface Model {
  root: Record<string, unknown>;
  format: CanvasFormat;
  nodes: unknown[];
  edges: unknown[];
}

const EMPTY: CanvasData = { nodes: [], edges: [] };

export interface CanvasDocumentOptions {
  path: WsPath;
  buffers: BufferStore;
}

export function createCanvasDocument(options: CanvasDocumentOptions): CanvasDocument {
  const { path, buffers } = options;
  const listeners = new Set<() => void>();
  let model: Model | null = null;
  let snap: CanvasDocumentSnapshot = { status: 'loading', data: EMPTY, readOnly: false, canUndo: false, canRedo: false, version: 0 };
  let bytes = 0;
  let undoStack: UndoEntry[] = [];
  let redoStack: UndoEntry[] = [];
  let merging: string | undefined;
  /** The text this document last handed to the buffer (or loaded from it). */
  let lastText: string | null = null;
  let flushQueued = false;
  let disposed = false;
  let readOnly = false;

  const publish = (patch: Partial<CanvasDocumentSnapshot>) => {
    snap = { ...snap, ...patch, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, version: snap.version + 1 };
    listeners.forEach((l) => l());
  };

  const budget = editorHistory(buffers).track(path, limit => {
    for (const stack of [undoStack, redoStack]) {
      while (bytes > limit && stack.length) bytes -= stack.shift()!.bytes;
    }
    publish({});
    return bytes;
  });

  const dataOf = (m: Model): CanvasData => ({ nodes: m.nodes.filter(isNode), edges: m.edges.filter(isEdge) });

  /** Loading never dirties the buffer: the text stays as it is until a command. */
  function load(buffer: FileBuffer) {
    lastText = buffer.text;
    const previous = snap.status === 'loading' ? spatialHistory.take(buffers, path, buffer.text) : undefined;
    const restored = buffer.state === 'readOnly' ? undefined : previous;
    undoStack = restored?.undoStack ?? [];
    redoStack = restored?.redoStack ?? [];
    bytes = restored?.bytes ?? 0;
    budget.update(bytes);
    merging = undefined;
    readOnly = buffer.state === 'readOnly';
    if (buffer.readOnlyReason === 'binary') {
      model = null;
      return publish({ status: 'invalid', data: EMPTY, error: 'Not a text file', readOnly: true });
    }
    if (buffer.text.trim() === '') {
      model = { root: { nodes: [], edges: [] }, format: DEFAULT_CANVAS_FORMAT, nodes: [], edges: [] };
      return publish({ status: 'ready', data: EMPTY, error: undefined, readOnly });
    }
    const parsed = parseCanvas(buffer.text, { fileRefs: false });
    if (!parsed.ok) {
      model = null;
      return publish({ status: 'invalid', data: EMPTY, error: parsed.error, readOnly });
    }
    const { root, format } = parsed.canvas;
    model = { root, format, nodes: Array.isArray(root.nodes) ? (root.nodes as unknown[]) : [], edges: Array.isArray(root.edges) ? (root.edges as unknown[]) : [] };
    publish({ status: 'ready', data: dataOf(model), error: undefined, readOnly });
  }

  function flush() {
    flushQueued = false;
    if (!model || disposed) return;
    const text = serializeCanvas(model.root, model.format);
    lastText = text;
    buffers.edit(path, text, 'user');
  }

  /** Several commands in one task serialize once. */
  function queueFlush() {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(flush);
  }

  function run(steps: readonly Step[]) {
    const m = model!;
    const lists: Record<ListName, unknown[]> = { nodes: m.nodes.slice(), edges: m.edges.slice() };
    for (const s of steps) {
      const list = lists[s.list];
      if (s.op === 'set') list[s.index] = s.value;
      else if (s.op === 'insert') list.splice(s.index, 0, s.value);
      else list.splice(s.index, 1);
    }
    m.nodes = lists.nodes;
    m.edges = lists.edges;
    // Assigning an existing key keeps its place in the file; a new board gains the keys.
    m.root.nodes = m.nodes;
    m.root.edges = m.edges;
  }

  const inverse = (steps: readonly Step[]): Step[] =>
    steps
      .map((s): Step => (s.op === 'set' ? { ...s, value: s.old, old: s.value } : s.op === 'insert' ? { ...s, op: 'remove' } : { ...s, op: 'insert' }))
      .reverse();

  function stepsFor(command: CanvasCommand, m: Model): Step[] {
    const nodeIndex = new Map<string, number>();
    m.nodes.forEach((n, i) => isNode(n) && nodeIndex.set(n.id, i));
    const edgeIndex = new Map<string, number>();
    m.edges.forEach((e, i) => isEdge(e) && edgeIndex.set(e.id, i));
    const steps: Step[] = [];
    const set = (list: ListName, index: number, value: unknown) => steps.push({ list, op: 'set', index, value, old: m[list][index] });
    const patchNode = (id: string, patch: Record<string, unknown>) => {
      const i = nodeIndex.get(id);
      if (i === undefined) return;
      const node = m.nodes[i] as CanvasNode;
      const next = withFields(node, patch);
      if (next !== node) set('nodes', i, next);
    };

    switch (command.type) {
      case 'add':
        command.nodes.forEach((node, i) => steps.push({ list: 'nodes', op: 'insert', index: m.nodes.length + i, value: rounded(node) }));
        (command.edges ?? []).forEach((edge, i) => steps.push({ list: 'edges', op: 'insert', index: m.edges.length + i, value: edge }));
        break;
      case 'connect':
        if (nodeIndex.has(command.edge.fromNode) && nodeIndex.has(command.edge.toNode)) {
          steps.push({ list: 'edges', op: 'insert', index: m.edges.length, value: command.edge });
        }
        break;
      case 'group':
        steps.push({ list: 'nodes', op: 'insert', index: 0, value: rounded(command.group) });
        break;
      case 'move':
        for (const [id, p] of Object.entries(command.positions)) patchNode(id, { x: Math.round(p.x), y: Math.round(p.y) });
        break;
      case 'resize': {
        const r = command.rect;
        patchNode(command.id, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
        break;
      }
      case 'editText': {
        const i = nodeIndex.get(command.id);
        if (i !== undefined && (m.nodes[i] as CanvasNode).type === 'text') patchNode(command.id, { text: command.text });
        break;
      }
      case 'label': {
        const label = command.label === '' ? undefined : command.label;
        const e = edgeIndex.get(command.id);
        if (e !== undefined) {
          const edge = m.edges[e] as CanvasEdge;
          const next = withFields(edge, { label });
          if (next !== edge) set('edges', e, next);
        } else if ((m.nodes[nodeIndex.get(command.id) ?? -1] as CanvasNode | undefined)?.type === 'group') {
          patchNode(command.id, { label });
        }
        break;
      }
      case 'replace': {
        const i = nodeIndex.get(command.node.id);
        if (i !== undefined) set('nodes', i, rounded(command.node));
        break;
      }
      case 'style': {
        for (const id of command.nodeIds ?? []) patchNode(id, command.patch);
        for (const id of command.edgeIds ?? []) {
          const idx = edgeIndex.get(id);
          if (idx === undefined) continue;
          const edge = m.edges[idx] as CanvasEdge;
          const next = withFields(edge, command.patch);
          if (next !== edge) set('edges', idx, next);
        }
        break;
      }
      case 'reorder': {
        const pick = new Set(command.nodeIds.filter((id) => nodeIndex.has(id)));
        if (pick.size === 0) break;
        const moving = m.nodes.filter((n) => isNode(n) && pick.has(n.id));
        const remaining = m.nodes.filter((n) => !(isNode(n) && pick.has(n.id)));
        let nextNodes: unknown[];
        if (command.order === 'front') {
          nextNodes = [...remaining, ...moving];
        } else {
          // Keep group nodes beneath cards when sending cards to the back.
          let insertAt = 0;
          while (insertAt < remaining.length && isNode(remaining[insertAt]) && (remaining[insertAt] as CanvasNode).type === 'group') insertAt++;
          nextNodes = [...remaining.slice(0, insertAt), ...moving, ...remaining.slice(insertAt)];
        }
        for (let i = 0; i < m.nodes.length; i++) {
          if (nextNodes[i] !== m.nodes[i]) set('nodes', i, nextNodes[i]);
        }
        break;
      }
      case 'delete': {
        const gone = new Set(command.nodeIds.filter((id) => nodeIndex.has(id)));
        const edgeGone = new Set(command.edgeIds);
        // Descending, so each index is still right when its step runs.
        for (let i = m.edges.length - 1; i >= 0; i--) {
          const e = m.edges[i];
          if (isEdge(e) && (edgeGone.has(e.id) || gone.has(e.fromNode) || gone.has(e.toNode))) steps.push({ list: 'edges', op: 'remove', index: i, value: e });
        }
        for (let i = m.nodes.length - 1; i >= 0; i--) {
          const n = m.nodes[i];
          if (isNode(n) && gone.has(n.id)) steps.push({ list: 'nodes', op: 'remove', index: i, value: n });
        }
        break;
      }
    }
    return steps;
  }

  function changed() {
    publish({ data: dataOf(model!) });
    queueFlush();
  }

  const unsubscribe = buffers.subscribe(path, (event) => {
    if (disposed) return;
    // An external change, or another editor of the same buffer: the board starts over (Clarification 8).
    if (event.type === 'reloaded') {
      const buffer = buffers.get(path);
      if (buffer) load(buffer);
    } else if (event.type === 'changed') {
      if (event.buffer.text !== lastText && !flushQueued) load(event.buffer);
      else if ((event.buffer.state === 'readOnly') !== readOnly) {
        readOnly = event.buffer.state === 'readOnly';
        publish({ readOnly });
      }
    } else if (event.type === 'closed') {
      model = null;
      publish({ status: 'error', data: EMPTY, error: 'The file was closed' });
    }
  });

  buffers.open(path).then(
    (buffer) => {
      if (!disposed && snap.status === 'loading') load(buffers.get(path) ?? buffer);
    },
    (error: unknown) => {
      if (!disposed) publish({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    },
  );

  return {
    path,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply(command, opts = {}) {
      if (!model || readOnly || disposed) return false;
      const steps = stepsFor(command, model);
      if (steps.length === 0) return false;
      run(steps);
      for (const entry of redoStack) bytes -= entry.bytes;
      redoStack = [];
      const top = undoStack[undoStack.length - 1];
      const size = JSON.stringify(steps).length * 2;
      if (opts.merge !== undefined && top && top.merge === opts.merge && merging === opts.merge) {
        top.steps.push(...steps);
        top.bytes += size;
      } else undoStack.push({ steps, bytes: size, ...(opts.merge !== undefined ? { merge: opts.merge } : {}) });
      bytes += size;
      budget.update(bytes);
      merging = opts.merge;
      changed();
      return true;
    },
    undo() {
      const entry = model && !readOnly ? undoStack.pop() : undefined;
      if (!entry) return false;
      merging = undefined;
      run(inverse(entry.steps));
      redoStack.push(entry);
      changed();
      return true;
    },
    redo() {
      const entry = model && !readOnly ? redoStack.pop() : undefined;
      if (!entry) return false;
      merging = undefined;
      run(entry.steps);
      undoStack.push(entry);
      changed();
      return true;
    },
    seal() {
      merging = undefined;
    },
    dispose() {
      if (disposed) return;
      if (flushQueued) flush();
      if (budget.release() && model && !readOnly && lastText !== null && (undoStack.length || redoStack.length)) {
        spatialHistory.save(buffers, path, lastText, { undoStack, redoStack, bytes }, bytes);
      }
      disposed = true;
      unsubscribe();
      listeners.clear();
    },
  };
}

/** The object with `patch` applied, keeping key order; the same object when nothing changes. `undefined` removes a key. */
function withFields<T extends Record<string, unknown>>(obj: T, patch: Record<string, unknown>): T {
  let out: Record<string, unknown> | null = null;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined ? !(k in obj) : obj[k] === v) continue;
    out ??= { ...obj };
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return (out ?? obj) as T;
}

function rounded<T extends CanvasNode>(node: T): T {
  return withFields(node, { x: Math.round(node.x), y: Math.round(node.y), width: Math.round(node.width), height: Math.round(node.height) });
}
