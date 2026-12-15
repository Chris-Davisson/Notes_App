import type { WsPath } from '../../contracts/paths';
import type { TaskAnchor } from '../../contracts/operation-stack';
import { DEFAULT_CANVAS_FORMAT, parseCanvas, serializeCanvas } from '../../shared/canvas-format';
import { behavior } from '../../shared/config';
import { isCanvasPath } from '../../shared/file-kind';
import { isObsidianKanbanMarkdown } from '../../shared/kanban-format';
import { linkText } from '../../shared/references/resolve';
import { wsBasename } from '../../shared/workspace-path';
import type { SpatialOp, WikiItem } from './actions';
import { ToolError } from './connection';

export function checkNote(path: WsPath, text: string) {
  if (!/\.(md|markdown|mdx)$/i.test(path) || isObsidianKanbanMarkdown(text)) {
    throw new ToolError('Choose a Markdown note. Use add_task for a Kanban board.');
  }
}

export function editNote(original: string, addition: string, match?: string) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const text = addition.replace(/\r\n?|\n/g, eol);
  if (match === undefined) {
    if (!text.trim()) throw new ToolError('Provide text to append.');
    return original + (original && !original.endsWith('\n') ? eol : '') + text;
  }
  const at = original.indexOf(match);
  if (!match || at < 0 || original.indexOf(match, at + 1) !== -1) {
    throw new ToolError('Match must occur exactly once. Read the document and include more context.');
  }
  const next = original.slice(0, at) + text + original.slice(at + match.length);
  if (!next.trim()) throw new ToolError('This change would clear the entire note.');
  return next;
}

function spatial(text: string) {
  const parsed = parseCanvas(text.trim() ? text : '{"nodes":[],"edges":[]}', { fileRefs: false });
  if (!parsed.ok) throw new ToolError('Invalid JSON Canvas. Repair it in the app first.');
  return parsed.canvas;
}

/** Keep excerpts small and omit arbitrary extension data from the outline. */
export async function outline(path: WsPath, text: string, offset: number, limit: number) {
  if (isCanvasPath(path)) {
    const { nodes, edges } = spatial(text).data;
    const total = nodes.length + edges.length;
    const cards = nodes.slice(offset, offset + limit).map((node) => {
      const { id, type, x, y, width, height } = node;
      const content = node.type === 'text' ? node.text : node.type === 'file' ? node.file
        : node.type === 'link' ? node.url : node.label;
      return { id, type, x, y, width, height, locked: node['x-locked'] === true,
        preview: typeof content === 'string' ? content.slice(0, 160) : undefined };
    });
    const start = Math.max(0, offset - nodes.length);
    const connections = edges.slice(start, start + limit - cards.length).map(({ id, fromNode, toNode, label }) =>
      ({ id, fromNode, toNode, label: typeof label === 'string' ? label.slice(0, 160) : undefined }));
    return { cards, connections, nextOffset: offset + limit < total ? offset + limit : null };
  }

  const { parseMarkdown } = await import('../../shared/md-bridge/parse');
  type Heading = { heading: string; depth: number; line: number; offset: number; endOffset: number };
  const headings: Heading[] = [];
  const parents: Heading[] = [];
  for (const node of parseMarkdown(text).children) {
    if (node.type !== 'heading' || node.position?.start.offset === undefined) continue;
    const start = node.position.start.offset;
    // A section includes its subsections and ends at the next peer or ancestor.
    while (parents.length && parents.at(-1)!.depth >= node.depth) parents.pop()!.endOffset = start;
    const entry = { heading: text.slice(start, node.position.end.offset).slice(0, 160), depth: node.depth,
      line: node.position.start.line, offset: start, endOffset: text.length };
    headings.push(entry);
    parents.push(entry);
  }
  return { headings: headings.slice(offset, offset + limit), nextOffset: offset + limit < headings.length ? offset + limit : null };
}

export function checkAnchor(path: WsPath, text: string, anchor: TaskAnchor) {
  if (isCanvasPath(path)) {
    if (anchor.kind === 'page') return;
    if (anchor.kind === 'node' && spatial(text).data.nodes.filter((n) => n.id === anchor.id).length === 1) return;
    throw new ToolError('Choose an existing unique node ID or the whole Page.');
  }
  checkNote(path, text);
  if (anchor.kind !== 'line' || anchor.line > text.split(/\r?\n/).length) throw new ToolError('Choose an existing Markdown line.');
}

/** Modify the parsed root so extension fields and unknown entries survive. */
export function editSpatial(path: WsPath, original: string, operations: SpatialOp[]) {
  if (!isCanvasPath(path)) throw new ToolError('Choose a Page or Canvas.');
  const { root, data, format } = spatial(original);
  const nodes = (root.nodes ??= []) as unknown[];
  const edges = (root.edges ??= []) as unknown[];
  const ids = new Set<string>();
  function reserve(id: string) {
    if (ids.has(id)) throw new ToolError('Duplicate object ID. Choose a unique ID.');
    ids.add(id);
  }
  for (const entry of [...nodes, ...edges]) {
    if (entry && typeof entry === 'object' && 'id' in entry && typeof entry.id === 'string') reserve(entry.id);
  }
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const defaults = behavior('newCardSize');
  for (const step of operations) {
    switch (step.op) {
      case 'add_text':
      case 'add_file': {
        reserve(step.id);
        const { id, x, y, width = /\.page$/i.test(path) ? behavior('pageColumnWidthPx') : defaults.width, height = defaults.height } = step;
        const box = { id, x, y, width, height };
        const node = step.op === 'add_text' ? { ...box, type: 'text' as const, text: step.text }
          : { ...box, type: 'file' as const, file: step.file };
        nodes.push(node);
        byId.set(id, node);
        break;
      }
      case 'set_text':
      case 'move': {
        const node = byId.get(step.id);
        if (!node || node['x-locked'] === true) throw new ToolError('Missing or locked node.');
        if (step.op === 'set_text') {
          if (node.type !== 'text') throw new ToolError('Choose a text node.');
          node.text = step.text;
        } else {
          node.x = step.x;
          node.y = step.y;
          node.width = step.width ?? node.width;
          node.height = step.height ?? node.height;
        }
        break;
      }
      case 'connect': {
        reserve(step.id);
        if (!byId.has(step.fromNode) || !byId.has(step.toNode)) throw new ToolError('Both endpoints must exist.');
        const { id, fromNode, toNode, label } = step;
        const edge = { id, fromNode, toNode, label };
        edges.push(edge);
        data.edges.push(edge);
        break;
      }
      case 'label_edge':
      case 'disconnect': {
        const edge = data.edges.find((candidate) => candidate.id === step.id);
        if (!edge || !edges.includes(edge) || edge['x-locked'] === true) throw new ToolError('Missing or locked edge.');
        if (step.op === 'label_edge') edge.label = step.label;
        else edges.splice(edges.indexOf(edge), 1);
        break;
      }
    }
  }
  return serializeCanvas(root, original.trim() ? format : DEFAULT_CANVAS_FORMAT);
}

const escapeLabel = (s: string) => s.replace(/[\\[\]*_`]/g, '\\$&');

export function wikiIndex(path: WsPath, title: string, intro: string | undefined, items: (WikiItem & { path: WsPath })[]) {
  const seen = new Set<string>();
  const groups = new Map<string, string[]>();
  for (const item of items) {
    if (seen.has(item.path)) throw new ToolError('Include each destination only once.');
    seen.add(item.path);
    const section = item.section ?? 'Topics';
    const entries = groups.get(section) ?? [];
    const label = item.label ?? wsBasename(item.path).replace(/\.[^.]+$/, '');
    const destination = linkText(path, item.path, './target', false);
    entries.push(`- [${escapeLabel(label)}](${destination})${item.summary ? ' — ' + item.summary : ''}`);
    groups.set(section, entries);
  }
  const sections = [...groups].map(([name, lines]) => '## ' + name + '\n\n' + lines.join('\n'));
  return ['# ' + title, intro, ...sections].filter(Boolean).join('\n\n') + '\n';
}
