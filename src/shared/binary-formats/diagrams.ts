import type { CanvasData, CanvasEdge, CanvasNode } from '../../contracts/canvas';

/**
 * Pure parsers and .canvas converters for Excalidraw (.excalidraw) and Mermaid
 * (.mermaid, .mmd) diagrams.
 */

export interface DiagramShape {
  id: string;
  kind: 'rect' | 'ellipse' | 'diamond' | 'text' | 'arrow' | 'line' | 'freedraw';
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  points?: { x: number; y: number }[];
  dashed?: boolean;
  /** Semantic color slot 1..6 when mapped, or undefined for theme default. */
  colorSlot?: string;
}

export interface ParsedDiagram {
  format: 'excalidraw' | 'mermaid';
  subType: string;
  bounds: { x: number; y: number; width: number; height: number };
  shapes: DiagramShape[];
}

function computeBounds(shapes: DiagramShape[]): ParsedDiagram['bounds'] {
  if (shapes.length === 0) return { x: 0, y: 0, width: 400, height: 300 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of shapes) {
    if (s.points && s.points.length > 0) {
      for (const p of s.points) {
        const px = s.x + p.x;
        const py = s.y + p.y;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
    } else {
      if (s.x < minX) minX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.x + s.width > maxX) maxX = s.x + s.width;
      if (s.y + s.height > maxY) maxY = s.y + s.height;
    }
  }
  const pad = 40;
  return { x: minX - pad, y: minY - pad, width: Math.max(200, maxX - minX + pad * 2), height: Math.max(150, maxY - minY + pad * 2) };
}

export function parseExcalidraw(text: string): { diagram: ParsedDiagram; canvas: CanvasData } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const elements = Array.isArray((raw as { elements?: unknown }).elements) ? ((raw as { elements: Record<string, unknown>[] }).elements ?? []) : null;
  if (!elements) return null;

  const active = elements.filter((el) => el && !el.isDeleted);
  const textByContainer = new Map<string, string>();
  const boundTextIds = new Set<string>();
  for (const el of active) {
    if (el.type === 'text' && typeof el.containerId === 'string' && typeof el.text === 'string' && typeof el.id === 'string') {
      textByContainer.set(el.containerId, el.text);
      boundTextIds.add(el.id);
    }
  }

  const shapes: DiagramShape[] = [];
  const canvasNodes: CanvasNode[] = [];
  const canvasEdges: CanvasEdge[] = [];

  for (const el of active) {
    const id = typeof el.id === 'string' ? el.id : `el-${shapes.length}`;
    if (boundTextIds.has(id)) continue;
    const x = typeof el.x === 'number' ? el.x : 0;
    const y = typeof el.y === 'number' ? el.y : 0;
    const width = Math.max(24, typeof el.width === 'number' ? Math.abs(el.width) : 120);
    const height = Math.max(24, typeof el.height === 'number' ? Math.abs(el.height) : 60);
    const t = String(el.type ?? '');
    const dashed = el.strokeStyle === 'dashed' || el.strokeStyle === 'dotted';

    if (t === 'rectangle' || t === 'ellipse' || t === 'diamond') {
      const label = textByContainer.get(id) ?? '';
      shapes.push({ id, kind: t === 'rectangle' ? 'rect' : t, x, y, width, height, label, dashed });
      canvasNodes.push({
        id,
        type: 'text',
        text: label || (t === 'diamond' ? '**Decision**' : ''),
        x: Math.round(x),
        y: Math.round(y),
        width: Math.max(140, Math.round(width)),
        height: Math.max(64, Math.round(height)),
      });
    } else if (t === 'text') {
      const label = typeof el.text === 'string' ? el.text : '';
      shapes.push({ id, kind: 'text', x, y, width, height, label });
      canvasNodes.push({
        id,
        type: 'text',
        text: label,
        x: Math.round(x),
        y: Math.round(y),
        width: Math.max(160, Math.round(width)),
        height: Math.max(60, Math.round(height)),
      });
    } else if (t === 'arrow' || t === 'line' || t === 'freedraw') {
      const pts = Array.isArray(el.points)
        ? (el.points as unknown[]).flatMap((p) =>
            Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' ? [{ x: p[0], y: p[1] }] : [],
          )
        : [];
      const label = textByContainer.get(id);
      shapes.push({ id, kind: t, x, y, width, height, points: pts, label, dashed });
      const fromId = (el.startBinding as { elementId?: string } | null)?.elementId;
      const toId = (el.endBinding as { elementId?: string } | null)?.elementId;
      if (t === 'arrow' && fromId && toId) {
        canvasEdges.push({
          id,
          fromNode: fromId,
          toNode: toId,
          ...(label ? { label } : {}),
        });
      }
    }
  }

  return {
    diagram: { format: 'excalidraw', subType: `${shapes.length} elements`, bounds: computeBounds(shapes), shapes },
    canvas: { nodes: canvasNodes, edges: canvasEdges },
  };
}

interface MermaidNode {
  id: string;
  label: string;
  shape: 'rect' | 'ellipse' | 'diamond';
}

interface MermaidEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
}

function parseMermaidNodeToken(raw: string, map: Map<string, MermaidNode>): string {
  const s = raw.trim();
  const m =
    /^([A-Za-z0-9_.-]+)\s*(?:\(\(([\s\S]+)\)\)|\{([\s\S]+)\}|\(([\s\S]+)\)|\[([\s\S]+)\])$/.exec(s) ??
    /^([A-Za-z0-9_.-]+)$/.exec(s);
  if (!m) {
    const fallback = s.replace(/[^A-Za-z0-9_.-]/g, '_') || 'node';
    if (!map.has(fallback)) map.set(fallback, { id: fallback, label: s, shape: 'rect' });
    return fallback;
  }
  const id = m[1]!;
  const label = (m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').replace(/^["']|["']$/g, '').trim();
  const shape: MermaidNode['shape'] = m[2] || m[4] ? 'ellipse' : m[3] ? 'diamond' : 'rect';
  const existing = map.get(id);
  if (!existing || (label && existing.label === id)) {
    map.set(id, { id, label: label || id, shape });
  }
  return id;
}

export function parseMermaid(text: string): { diagram: ParsedDiagram; canvas: CanvasData } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));

  const header = lines[0] ?? 'flowchart TD';
  if (/^sequenceDiagram\b/i.test(header)) {
    const actors: string[] = [];
    const actorSet = new Set<string>();
    const ensureActor = (a: string) => {
      const clean = a.trim();
      if (clean && !actorSet.has(clean)) {
        actorSet.add(clean);
        actors.push(clean);
      }
      return clean;
    };
    const messages: { from: string; to: string; text: string; dashed: boolean }[] = [];
    for (const line of lines.slice(1)) {
      const pm = /^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i.exec(line);
      if (pm) {
        ensureActor(pm[1]!);
        continue;
      }
      const mm = /^([A-Za-z0-9_.-]+)\s*(--?>?>?|-x|--x)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
      if (mm) {
        const from = ensureActor(mm[1]!);
        const to = ensureActor(mm[3]!);
        messages.push({ from, to, text: mm[4]!.trim(), dashed: mm[2]!.startsWith('--') });
      }
    }
    const shapes: DiagramShape[] = [];
    const colGap = 220;
    const rowGap = 64;
    const actorX = new Map<string, number>();
    actors.forEach((a, i) => {
      const x = i * colGap;
      actorX.set(a, x + 70);
      shapes.push({ id: `actor-${a}`, kind: 'rect', x, y: 0, width: 140, height: 44, label: a, colorSlot: String((i % 6) + 1) });
      const totalH = Math.max(120, (messages.length + 1) * rowGap);
      shapes.push({ id: `life-${a}`, kind: 'line', x: x + 70, y: 44, width: 1, height: totalH, points: [{ x: 0, y: 0 }, { x: 0, y: totalH }], dashed: true });
    });
    messages.forEach((msg, idx) => {
      const x1 = actorX.get(msg.from) ?? 0;
      const x2 = actorX.get(msg.to) ?? 180;
      const y = 84 + idx * rowGap;
      shapes.push({
        id: `msg-${idx}`,
        kind: 'arrow',
        x: x1,
        y,
        width: Math.abs(x2 - x1),
        height: 1,
        points: [{ x: 0, y: 0 }, { x: x2 - x1, y: 0 }],
        label: msg.text,
        dashed: msg.dashed,
      });
    });
    const canvasNodes: CanvasNode[] = actors.map((a, i) => ({
      id: a,
      type: 'text',
      text: `### ${a}`,
      x: i * 280,
      y: 0,
      width: 200,
      height: 80,
      color: String((i % 6) + 1),
    }));
    const canvasEdges: CanvasEdge[] = messages.map((m, i) => ({
      id: `e-${i}`,
      fromNode: m.from,
      toNode: m.to,
      ...(m.text ? { label: `${i + 1}. ${m.text}` } : {}),
    }));
    return {
      diagram: { format: 'mermaid', subType: 'sequenceDiagram', bounds: computeBounds(shapes), shapes },
      canvas: { nodes: canvasNodes, edges: canvasEdges },
    };
  }

  const horizontal = /\b(?:LR|RL)\b/i.test(header);
  const nodes = new Map<string, MermaidNode>();
  const edges: MermaidEdge[] = [];

  for (const line of lines.slice(1)) {
    if (/^(?:subgraph|end|style|classDef|class|click|direction)\b/i.test(line)) continue;
    const edgeMatch = /^(.+?)\s*(-->|-\.->|==>|---|--)\s*(?:\|([^|]*)\|\s*)?(.+)$/.exec(line);
    if (edgeMatch) {
      const from = parseMermaidNodeToken(edgeMatch[1]!, nodes);
      const to = parseMermaidNodeToken(edgeMatch[4]!, nodes);
      edges.push({ from, to, label: edgeMatch[3]?.trim() || undefined, dashed: edgeMatch[2] === '-.->' });
    } else if (/^[A-Za-z0-9_.-]+/.test(line)) {
      parseMermaidNodeToken(line, nodes);
    }
  }

  // Assign topological ranks.
  const rank = new Map<string, number>();
  for (const id of nodes.keys()) rank.set(id, 0);
  for (let pass = 0; pass < nodes.size; pass++) {
    for (const e of edges) {
      const rFrom = rank.get(e.from) ?? 0;
      const rTo = rank.get(e.to) ?? 0;
      if (rTo <= rFrom && e.from !== e.to) rank.set(e.to, rFrom + 1);
    }
  }

  const byRank = new Map<number, MermaidNode[]>();
  for (const n of nodes.values()) {
    const r = rank.get(n.id) ?? 0;
    const list = byRank.get(r) ?? [];
    list.push(n);
    byRank.set(r, list);
  }

  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();
  const shapes: DiagramShape[] = [];
  const cardW = 180;
  const cardH = 64;
  const gapMain = horizontal ? 260 : 140;
  const gapCross = horizontal ? 110 : 220;

  for (const [r, list] of [...byRank.entries()].sort((a, b) => a[0] - b[0])) {
    list.forEach((n, idx) => {
      const offsetCross = (idx - (list.length - 1) / 2) * gapCross;
      const x = horizontal ? r * gapMain : offsetCross;
      const y = horizontal ? offsetCross : r * gapMain;
      pos.set(n.id, { x, y, w: cardW, h: cardH });
      shapes.push({
        id: n.id,
        kind: n.shape,
        x,
        y,
        width: cardW,
        height: cardH,
        label: n.label,
        colorSlot: String(((r % 6) + 1)),
      });
    });
  }

  edges.forEach((e, idx) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return;
    const sx = horizontal ? a.x + a.w : a.x + a.w / 2;
    const sy = horizontal ? a.y + a.h / 2 : a.y + a.h;
    const tx = horizontal ? b.x : b.x + b.w / 2;
    const ty = horizontal ? b.y + b.h / 2 : b.y;
    shapes.push({
      id: `edge-${idx}`,
      kind: 'arrow',
      x: sx,
      y: sy,
      width: Math.abs(tx - sx),
      height: Math.abs(ty - sy),
      points: [{ x: 0, y: 0 }, { x: tx - sx, y: ty - sy }],
      label: e.label,
      dashed: e.dashed,
    });
  });

  const canvasNodes: CanvasNode[] = [...nodes.values()].map((n) => {
    const p = pos.get(n.id) ?? { x: 0, y: 0, w: cardW, h: cardH };
    const r = rank.get(n.id) ?? 0;
    return {
      id: n.id,
      type: 'text',
      text: n.shape === 'diamond' ? `**${n.label}**` : n.label,
      x: Math.round(p.x),
      y: Math.round(p.y),
      width: 220,
      height: 84,
      color: String((r % 6) + 1),
    };
  });

  const canvasEdges: CanvasEdge[] = edges.map((e, idx) => ({
    id: `e-${idx}`,
    fromNode: e.from,
    toNode: e.to,
    ...(horizontal ? { fromSide: 'right' as const, toSide: 'left' as const } : { fromSide: 'bottom' as const, toSide: 'top' as const }),
    ...(e.label ? { label: e.label } : {}),
  }));

  return {
    diagram: { format: 'mermaid', subType: horizontal ? 'flowchart LR' : 'flowchart TD', bounds: computeBounds(shapes), shapes },
    canvas: { nodes: canvasNodes, edges: canvasEdges },
  };
}
