import type { CanvasData, CanvasEdge, CanvasGroupNode, CanvasNode, CanvasRect } from '../../contracts/canvas';

/**
 * Pure spatial layout, alignment, snap guides, subgraph cloning, presentation
 * ordering, starter Canvas Doc templates, and vector SVG / Markdown synthesis
 * for `.canvas` boards.
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface SnapGuide {
  axis: 'x' | 'y';
  /** World X (for vertical guide) or World Y (for horizontal guide). */
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

/** Smart alignment snapping of a dragged rect against candidate nodes. */
export function snapRect(rect: CanvasRect, candidates: readonly CanvasNode[], threshold: number): SnapResult {
  let bestDx: number | null = null;
  let bestDy: number | null = null;
  let guideX: SnapGuide | null = null;
  let guideY: SnapGuide | null = null;

  const xs = [rect.x, rect.x + rect.width / 2, rect.x + rect.width];
  const ys = [rect.y, rect.y + rect.height / 2, rect.y + rect.height];

  for (const n of candidates) {
    if (n.type === 'group') continue;
    const cxs = [n.x, n.x + n.width / 2, n.x + n.width];
    const cys = [n.y, n.y + n.height / 2, n.y + n.height];

    for (const mx of xs) {
      for (const tx of cxs) {
        const d = tx - mx;
        if (Math.abs(d) <= threshold && (bestDx === null || Math.abs(d) < Math.abs(bestDx))) {
          bestDx = d;
          guideX = {
            axis: 'x',
            at: tx,
            from: Math.min(rect.y, n.y) - 24,
            to: Math.max(rect.y + rect.height, n.y + n.height) + 24,
          };
        }
      }
    }
    for (const my of ys) {
      for (const ty of cys) {
        const d = ty - my;
        if (Math.abs(d) <= threshold && (bestDy === null || Math.abs(d) < Math.abs(bestDy))) {
          bestDy = d;
          guideY = {
            axis: 'y',
            at: ty,
            from: Math.min(rect.x, n.x) - 24,
            to: Math.max(rect.x + rect.width, n.x + n.width) + 24,
          };
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (guideX) guides.push(guideX);
  if (guideY) guides.push(guideY);
  return {
    x: Math.round(rect.x + (bestDx ?? 0)),
    y: Math.round(rect.y + (bestDy ?? 0)),
    guides,
  };
}

/** Aligns 2+ nodes along the requested edge or axis center. */
export function alignNodes(nodes: readonly CanvasNode[], mode: AlignMode): Record<string, Point2D> {
  if (nodes.length < 2) return {};
  const out: Record<string, Point2D> = {};
  switch (mode) {
    case 'left': {
      const target = Math.min(...nodes.map((n) => n.x));
      for (const n of nodes) out[n.id] = { x: target, y: n.y };
      break;
    }
    case 'centerX': {
      const min = Math.min(...nodes.map((n) => n.x));
      const max = Math.max(...nodes.map((n) => n.x + n.width));
      const mid = (min + max) / 2;
      for (const n of nodes) out[n.id] = { x: Math.round(mid - n.width / 2), y: n.y };
      break;
    }
    case 'right': {
      const target = Math.max(...nodes.map((n) => n.x + n.width));
      for (const n of nodes) out[n.id] = { x: target - n.width, y: n.y };
      break;
    }
    case 'top': {
      const target = Math.min(...nodes.map((n) => n.y));
      for (const n of nodes) out[n.id] = { x: n.x, y: target };
      break;
    }
    case 'centerY': {
      const min = Math.min(...nodes.map((n) => n.y));
      const max = Math.max(...nodes.map((n) => n.y + n.height));
      const mid = (min + max) / 2;
      for (const n of nodes) out[n.id] = { x: n.x, y: Math.round(mid - n.height / 2) };
      break;
    }
    case 'bottom': {
      const target = Math.max(...nodes.map((n) => n.y + n.height));
      for (const n of nodes) out[n.id] = { x: n.x, y: target - n.height };
      break;
    }
  }
  return out;
}

/** Distributes 3+ nodes evenly along X or Y with equal visual gaps. */
export function distributeNodes(nodes: readonly CanvasNode[], axis: 'x' | 'y'): Record<string, Point2D> {
  if (nodes.length < 3) return {};
  const sorted = [...nodes].sort((a, b) => (axis === 'x' ? a.x - b.x : a.y - b.y));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const totalSpan = axis === 'x' ? last.x + last.width - first.x : last.y + last.height - first.y;
  const sumSizes = sorted.reduce((acc, n) => acc + (axis === 'x' ? n.width : n.height), 0);
  const gap = (totalSpan - sumSizes) / (sorted.length - 1);

  const out: Record<string, Point2D> = {};
  let cursor = axis === 'x' ? first.x : first.y;
  for (const n of sorted) {
    out[n.id] = axis === 'x' ? { x: Math.round(cursor), y: n.y } : { x: n.x, y: Math.round(cursor) };
    cursor += (axis === 'x' ? n.width : n.height) + gap;
  }
  return out;
}

/** Packs cards into a clean multi-column masonry/grid starting near their current top-left. */
export function layoutGrid(nodes: readonly CanvasNode[], gap = 36): Record<string, Point2D> {
  const cards = nodes.filter((n) => n.type !== 'group');
  if (cards.length === 0) return {};
  const originX = Math.min(...cards.map((n) => n.x));
  const originY = Math.min(...cards.map((n) => n.y));
  const cols = Math.max(1, Math.ceil(Math.sqrt(cards.length)));
  const ordered = [...cards].sort((a, b) => a.y - b.y || a.x - b.x);

  const colWidths = new Array<number>(cols).fill(0);
  ordered.forEach((n, idx) => {
    const c = idx % cols;
    if (n.width > colWidths[c]!) colWidths[c] = n.width;
  });

  const colX: number[] = [];
  let cx = originX;
  for (let c = 0; c < cols; c++) {
    colX.push(cx);
    cx += colWidths[c]! + gap;
  }

  const out: Record<string, Point2D> = {};
  let y = originY;
  for (let r = 0; r < ordered.length; r += cols) {
    const rowSlice = ordered.slice(r, r + cols);
    let rowH = 0;
    rowSlice.forEach((n, c) => {
      out[n.id] = { x: Math.round(colX[c]!), y: Math.round(y) };
      if (n.height > rowH) rowH = n.height;
    });
    y += rowH + gap;
  }
  return out;
}

/**
 * Sugiyama-inspired layered flow layout (LR or TB): assigns cycle-safe ranks,
 * orders nodes within each rank by neighbor barycenters to reduce crossings,
 * and spaces layers using each card's real width and height.
 */
export function layoutLayered(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  direction: 'LR' | 'TB',
  gapMain = 96,
  gapCross = 40,
): Record<string, Point2D> {
  const cards = nodes.filter((n) => n.type !== 'group');
  if (cards.length === 0) return {};
  const idSet = new Set(cards.map((n) => n.id));
  const validEdges = edges.filter((e) => idSet.has(e.fromNode) && idSet.has(e.toNode) && e.fromNode !== e.toNode);

  if (validEdges.length === 0) return layoutGrid(cards);

  const originX = Math.min(...cards.map((n) => n.x));
  const originY = Math.min(...cards.map((n) => n.y));

  // Cycle-safe rank assignment via bounded Bellman-Ford relaxation.
  const rank = new Map<string, number>();
  for (const n of cards) rank.set(n.id, 0);
  const inDeg = new Map<string, number>();
  for (const n of cards) inDeg.set(n.id, 0);
  for (const e of validEdges) inDeg.set(e.toNode, (inDeg.get(e.toNode) ?? 0) + 1);

  const visited = new Set<string>();
  const queue = cards.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  if (queue.length === 0) queue.push(cards[0]!.id);

  while (queue.length > 0) {
    const u = queue.shift()!;
    visited.add(u);
    const ru = rank.get(u) ?? 0;
    for (const e of validEdges) {
      if (e.fromNode !== u) continue;
      const rv = rank.get(e.toNode) ?? 0;
      if (rv < ru + 1 && ru + 1 < cards.length) {
        rank.set(e.toNode, ru + 1);
        if (!visited.has(e.toNode)) queue.push(e.toNode);
      }
    }
  }

  const layers = new Map<number, CanvasNode[]>();
  for (const n of cards) {
    const r = rank.get(n.id) ?? 0;
    const arr = layers.get(r) ?? [];
    arr.push(n);
    layers.set(r, arr);
  }

  const sortedLayerKeys = [...layers.keys()].sort((a, b) => a - b);

  // Two-pass barycenter ordering to minimize edge crossings.
  const orderIndex = new Map<string, number>();
  for (const k of sortedLayerKeys) {
    layers.get(k)!.forEach((n, idx) => orderIndex.set(n.id, idx));
  }
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const k of sortedLayerKeys.slice(1)) {
      const list = layers.get(k)!;
      list.sort((a, b) => {
        const parentsOf = (id: string) => validEdges.filter((e) => e.toNode === id).map((e) => orderIndex.get(e.fromNode) ?? 0);
        const pa = parentsOf(a.id);
        const pb = parentsOf(b.id);
        const ba = pa.length ? pa.reduce((s, v) => s + v, 0) / pa.length : (orderIndex.get(a.id) ?? 0);
        const bb = pb.length ? pb.reduce((s, v) => s + v, 0) / pb.length : (orderIndex.get(b.id) ?? 0);
        return ba - bb;
      });
      list.forEach((n, idx) => orderIndex.set(n.id, idx));
    }
  }

  // Compute cross-axis extent of the widest layer to center all layers cleanly.
  const layerCrossSpan = new Map<number, number>();
  let maxCrossSpan = 0;
  for (const k of sortedLayerKeys) {
    const list = layers.get(k)!;
    const span = list.reduce((s, n) => s + (direction === 'LR' ? n.height : n.width), 0) + Math.max(0, list.length - 1) * gapCross;
    layerCrossSpan.set(k, span);
    if (span > maxCrossSpan) maxCrossSpan = span;
  }

  const out: Record<string, Point2D> = {};
  let mainCursor = direction === 'LR' ? originX : originY;

  for (const k of sortedLayerKeys) {
    const list = layers.get(k)!;
    const span = layerCrossSpan.get(k) ?? 0;
    let crossCursor = (direction === 'LR' ? originY : originX) + (maxCrossSpan - span) / 2;
    let maxMainSize = 0;

    for (const n of list) {
      if (direction === 'LR') {
        out[n.id] = { x: Math.round(mainCursor), y: Math.round(crossCursor) };
        crossCursor += n.height + gapCross;
        if (n.width > maxMainSize) maxMainSize = n.width;
      } else {
        out[n.id] = { x: Math.round(crossCursor), y: Math.round(mainCursor) };
        crossCursor += n.width + gapCross;
        if (n.height > maxMainSize) maxMainSize = n.height;
      }
    }
    mainCursor += maxMainSize + gapMain;
  }

  return out;
}

/** Radial mind-map layout around the highest-degree hub node. */
export function layoutRadial(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): Record<string, Point2D> {
  const cards = nodes.filter((n) => n.type !== 'group');
  if (cards.length <= 1) return {};
  const idSet = new Set(cards.map((n) => n.id));
  const adj = new Map<string, Set<string>>();
  for (const n of cards) adj.set(n.id, new Set());
  for (const e of edges) {
    if (idSet.has(e.fromNode) && idSet.has(e.toNode) && e.fromNode !== e.toNode) {
      adj.get(e.fromNode)!.add(e.toNode);
      adj.get(e.toNode)!.add(e.fromNode);
    }
  }

  let hub = cards[0]!;
  let bestDeg = -1;
  for (const n of cards) {
    const d = adj.get(n.id)?.size ?? 0;
    if (d > bestDeg) {
      bestDeg = d;
      hub = n;
    }
  }

  const dist = new Map<string, number>([[hub.id, 0]]);
  const queue = [hub.id];
  while (queue.length > 0) {
    const u = queue.shift()!;
    const du = dist.get(u)!;
    for (const v of adj.get(u) ?? []) {
      if (!dist.has(v)) {
        dist.set(v, du + 1);
        queue.push(v);
      }
    }
  }
  const maxRing = Math.max(0, ...dist.values());
  for (const n of cards) if (!dist.has(n.id)) dist.set(n.id, maxRing + 1);

  const rings = new Map<number, CanvasNode[]>();
  for (const n of cards) {
    const r = dist.get(n.id)!;
    const list = rings.get(r) ?? [];
    list.push(n);
    rings.set(r, list);
  }

  const cx = hub.x + hub.width / 2;
  const cy = hub.y + hub.height / 2;
  const out: Record<string, Point2D> = { [hub.id]: { x: Math.round(hub.x), y: Math.round(hub.y) } };

  for (const [r, list] of rings) {
    if (r === 0) continue;
    const circumferenceNeeded = list.reduce((s, n) => s + Math.hypot(n.width, n.height) + 48, 0);
    const radius = Math.max(r * 340, circumferenceNeeded / (2 * Math.PI));
    list.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / list.length - Math.PI / 2;
      out[n.id] = {
        x: Math.round(cx + Math.cos(angle) * radius - n.width / 2),
        y: Math.round(cy + Math.sin(angle) * radius - n.height / 2),
      };
    });
  }
  return out;
}

/** Clones a set of nodes and all edges whose endpoints are both inside the selection. */
export function cloneSubgraph(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  selectedIds: ReadonlySet<string>,
  offset: Point2D,
  makeId: () => string,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const picked = nodes.filter((n) => selectedIds.has(n.id));
  const idMap = new Map<string, string>();
  const clonedNodes = picked.map((n) => {
    const nextId = makeId();
    idMap.set(n.id, nextId);
    return {
      ...structuredClone(n),
      id: nextId,
      x: Math.round(n.x + offset.x),
      y: Math.round(n.y + offset.y),
    };
  });
  const clonedEdges = edges
    .filter((e) => idMap.has(e.fromNode) && idMap.has(e.toNode))
    .map((e) => ({
      ...structuredClone(e),
      id: makeId(),
      fromNode: idMap.get(e.fromNode)!,
      toNode: idMap.get(e.toNode)!,
    }));
  return { nodes: clonedNodes, edges: clonedEdges };
}

export interface PresentationFrame {
  id: string;
  title: string;
  rect: CanvasRect;
}

/** Builds ordered Presentation / Story frames from groups (or top-level cards if ungrouped). */
export function presentationFramesOf(data: CanvasData): PresentationFrame[] {
  const groups = data.nodes.filter((n): n is CanvasGroupNode => n.type === 'group');
  if (groups.length > 0) {
    const sorted = [...groups].sort((a, b) => {
      const na = /^(\d+)[.):\s]/.exec(a.label ?? '');
      const nb = /^(\d+)[.):\s]/.exec(b.label ?? '');
      if (na && nb) return Number(na[1]) - Number(nb[1]);
      if (Math.abs(a.y - b.y) > 120) return a.y - b.y;
      return a.x - b.x;
    });
    return sorted.map((g, i) => ({
      id: g.id,
      title: g.label?.trim() || `Section ${i + 1}`,
      rect: { x: g.x, y: g.y, width: g.width, height: g.height },
    }));
  }
  const cards = [...data.nodes]
    .filter((n) => n.type !== 'group')
    .sort((a, b) => (Math.abs(a.y - b.y) > 100 ? a.y - b.y : a.x - b.x));
  return cards.map((n, i) => ({
    id: n.id,
    title:
      n.type === 'text'
        ? (n.text.split(/\r?\n/)[0]?.replace(/^#+\s*/, '').trim().slice(0, 48) || `Card ${i + 1}`)
        : n.type === 'file'
          ? n.file.slice(n.file.lastIndexOf('/') + 1)
          : n.type === 'link'
            ? n.url
            : `Item ${i + 1}`,
    rect: { x: n.x, y: n.y, width: n.width, height: n.height },
  }));
}

/* ---------------------------------------------------------------- Templates */

export type CanvasTemplateId = 'architecture' | 'research' | 'roadmap' | 'mindmap';

export function buildCanvasTemplate(kind: CanvasTemplateId, center: Point2D, makeId: () => string): CanvasData {
  const cx = Math.round(center.x);
  const cy = Math.round(center.y);

  if (kind === 'architecture') {
    const gIn = makeId();
    const gCore = makeId();
    const gOut = makeId();
    const n1 = makeId();
    const n2 = makeId();
    const n3 = makeId();
    const n4 = makeId();
    return {
      nodes: [
        { id: gIn, type: 'group', label: '1. Ingestion & Edge', x: cx - 560, y: cy - 180, width: 320, height: 360, color: '5' },
        { id: gCore, type: 'group', label: '2. Core Domain Engine', x: cx - 180, y: cy - 180, width: 360, height: 360, color: '6' },
        { id: gOut, type: 'group', label: '3. Storage & Views', x: cx + 240, y: cy - 180, width: 320, height: 360, color: '4' },
        { id: n1, type: 'text', text: '### Client / Input Surface\nTyped contracts & validated events.', x: cx - 520, y: cy - 80, width: 240, height: 150, color: '5' },
        { id: n2, type: 'text', text: '### State Coordinator\nSingle source of truth, conflict-safe pipeline.', x: cx - 120, y: cy - 120, width: 240, height: 120, color: '6' },
        { id: n3, type: 'text', text: '### Worker Indexer\nOff-thread full-text & reference graph.', x: cx - 120, y: cy + 30, width: 240, height: 120, color: '3' },
        { id: n4, type: 'text', text: '### Plain-File Persistence\nAtomic writes, content-addressed history.', x: cx + 280, y: cy - 80, width: 240, height: 150, color: '4' },
      ],
      edges: [
        { id: makeId(), fromNode: n1, fromSide: 'right', toNode: n2, toSide: 'left', label: 'IPC invoke' },
        { id: makeId(), fromNode: n2, fromSide: 'bottom', toNode: n3, toSide: 'top', label: 'stream scan' },
        { id: makeId(), fromNode: n2, fromSide: 'right', toNode: n4, toSide: 'left', label: 'atomic write' },
      ],
    };
  }

  if (kind === 'research') {
    const q = makeId();
    const s1 = makeId();
    const s2 = makeId();
    const syn = makeId();
    return {
      nodes: [
        { id: makeId(), type: 'group', label: 'Research Synthesis Canvas', x: cx - 480, y: cy - 220, width: 960, height: 460, color: '5' },
        { id: q, type: 'text', text: '## Central Question\nWhat hypothesis or design tradeoff are we testing?', x: cx - 420, y: cy - 70, width: 260, height: 150, color: '3' },
        { id: s1, type: 'text', text: '### Evidence A\n- Key finding\n- Supporting metric', x: cx - 90, y: cy - 160, width: 250, height: 140, color: '5' },
        { id: s2, type: 'text', text: '### Counter-Evidence B\n- Edge cases\n- Constraints', x: cx - 90, y: cy + 30, width: 250, height: 140, color: '1' },
        { id: syn, type: 'text', text: '## Synthesis & Decision\nActionable conclusion backed by linked notes.', x: cx + 230, y: cy - 70, width: 220, height: 160, color: '4' },
      ],
      edges: [
        { id: makeId(), fromNode: q, fromSide: 'right', toNode: s1, toSide: 'left', label: 'supports' },
        { id: makeId(), fromNode: q, fromSide: 'right', toNode: s2, toSide: 'left', label: 'challenges' },
        { id: makeId(), fromNode: s1, fromSide: 'right', toNode: syn, toSide: 'left' },
        { id: makeId(), fromNode: s2, fromSide: 'right', toNode: syn, toSide: 'left' },
      ],
    };
  }

  if (kind === 'roadmap') {
    const cols = [
      { label: 'Now (In Flight)', color: '1', x: cx - 490, card: '### Active Milestone\n- [ ] Core implementation\n- [ ] Verification gates' },
      { label: 'Next (Queued)', color: '3', x: cx - 150, card: '### Upcoming\n- [ ] Polish & benchmarks\n- [ ] Edge-case hardening' },
      { label: 'Shipped', color: '4', x: cx + 190, card: '### Done\n- [x] Architecture & contracts' },
    ];
    const nodes: CanvasNode[] = [];
    for (const c of cols) {
      nodes.push({ id: makeId(), type: 'group', label: c.label, x: c.x, y: cy - 200, width: 300, height: 400, color: c.color });
      nodes.push({ id: makeId(), type: 'text', text: c.card, x: c.x + 24, y: cy - 130, width: 252, height: 160, color: c.color });
    }
    return { nodes, edges: [] };
  }

  // Mind Map
  const root = makeId();
  const branches = [
    { label: '### Product Vision\nGoals & user feel', dx: -340, dy: -140, c: '5' },
    { label: '### Technical Stack\nBlocks & contracts', dx: 340, dy: -140, c: '6' },
    { label: '### Risks & Open Questions\nSpikes & gates', dx: -340, dy: 140, c: '2' },
    { label: '### Next Actions\nImmediate deliverables', dx: 340, dy: 140, c: '4' },
  ];
  const nodes: CanvasNode[] = [{ id: root, type: 'text', text: '# Core Topic\nDouble-click to edit, press Tab to branch.', x: cx - 140, y: cy - 60, width: 280, height: 120, color: '3' }];
  const edges: CanvasEdge[] = [];
  for (const b of branches) {
    const id = makeId();
    nodes.push({ id, type: 'text', text: b.label, x: cx + b.dx - 115, y: cy + b.dy - 55, width: 230, height: 110, color: b.c });
    edges.push({ id: makeId(), fromNode: root, toNode: id, color: b.c });
  }
  return { nodes, edges };
}

/* ---------------------------------------------------------------- SVG & Markdown Export */

export interface SvgExportPalette {
  bg: string;
  cardBg: string;
  cardBorder: string;
  borderWidth?: number;
  groupBg: string;
  groupBorder: string;
  text: string;
  muted: string;
  edge: string;
  presets: Record<string, string>;
}

const escXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Exports a `.canvas` board to a clean standalone vector `.svg` document. */
export function canvasToSvg(data: CanvasData, palette: SvgExportPalette): string {
  const pad = 48;
  let minX = 0;
  let minY = 0;
  let maxX = 800;
  let maxY = 600;
  if (data.nodes.length > 0) {
    minX = Math.min(...data.nodes.map((n) => n.x)) - pad;
    minY = Math.min(...data.nodes.map((n) => n.y)) - pad;
    maxX = Math.max(...data.nodes.map((n) => n.x + n.width)) + pad;
    maxY = Math.max(...data.nodes.map((n) => n.y + n.height)) + pad;
  }
  const w = Math.max(200, Math.round(maxX - minX));
  const h = Math.max(150, Math.round(maxY - minY));
  const resolveColor = (c: string | undefined, fallback: string) => (c ? (palette.presets[c] ?? c) : fallback);

  const nodeMap = new Map(data.nodes.map((n) => [n.id, n]));
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${Math.round(minX)} ${Math.round(minY)} ${w} ${h}" width="${w}" height="${h}">`,
    `  <defs>`,
    `    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `      <path d="M 0 1 L 10 5 L 0 9 z" fill="${escXml(palette.edge)}" />`,
    `    </marker>`,
    `  </defs>`,
    `  <rect x="${Math.round(minX)}" y="${Math.round(minY)}" width="${w}" height="${h}" fill="${escXml(palette.bg)}" />`,
  ];

  // Groups
  for (const g of data.nodes) {
    if (g.type !== 'group') continue;
    const stroke = resolveColor(g.color, palette.groupBorder);
    parts.push(`  <rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="12" fill="${escXml(palette.groupBg)}" stroke="${escXml(stroke)}" stroke-width="${palette.borderWidth ?? 2}" />`);
    if (g.label) {
      parts.push(`  <text x="${g.x + 14}" y="${g.y + 24}" fill="${escXml(stroke)}" font-family="system-ui, sans-serif" font-size="14" font-weight="600">${escXml(g.label)}</text>`);
    }
  }

  // Edges
  for (const e of data.edges) {
    const from = nodeMap.get(e.fromNode);
    const to = nodeMap.get(e.toNode);
    if (!from || !to) continue;
    const x1 = Math.round(from.x + from.width / 2);
    const y1 = Math.round(from.y + from.height / 2);
    const x2 = Math.round(to.x + to.width / 2);
    const y2 = Math.round(to.y + to.height / 2);
    const stroke = resolveColor(e.color, palette.edge);
    const dash = e['x-line'] === 'dashed' || e['x-line'] === 'animated' ? ' stroke-dasharray="6 4"' : e['x-line'] === 'dotted' ? ' stroke-dasharray="2 4"' : '';
    const markerEnd = (e.toEnd ?? 'arrow') === 'arrow' ? ' marker-end="url(#arrow)"' : '';
    const markerStart = e.fromEnd === 'arrow' ? ' marker-start="url(#arrow)"' : '';
    parts.push(`  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escXml(stroke)}" stroke-width="2"${dash}${markerStart}${markerEnd} />`);
    if (e.label) {
      const mx = Math.round((x1 + x2) / 2);
      const my = Math.round((y1 + y2) / 2);
      parts.push(`  <text x="${mx}" y="${my - 6}" text-anchor="middle" fill="${escXml(palette.text)}" font-family="system-ui, sans-serif" font-size="11">${escXml(e.label)}</text>`);
    }
  }

  // Cards
  for (const n of data.nodes) {
    if (n.type === 'group') continue;
    const border = resolveColor(n.color, palette.cardBorder);
    parts.push(`  <rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="${escXml(palette.cardBg)}" stroke="${escXml(border)}" stroke-width="${palette.borderWidth ?? 1.5}" />`);
    const lines =
      n.type === 'text'
        ? n.text
            .split(/\r?\n/)
            .map((l) => l.replace(/^#+\s*/, '').trim())
            .filter(Boolean)
            .slice(0, 6)
        : n.type === 'file'
          ? [n.file]
          : [n.url];
    lines.forEach((line, idx) => {
      const trimmed = line.length > 42 ? `${line.slice(0, 39)}...` : line;
      parts.push(
        `  <text x="${n.x + 12}" y="${n.y + 24 + idx * 18}" fill="${escXml(idx === 0 ? palette.text : palette.muted)}" font-family="system-ui, sans-serif" font-size="${idx === 0 ? 13 : 11}" font-weight="${idx === 0 ? 600 : 400}">${escXml(trimmed)}</text>`,
      );
    });
  }

  parts.push('</svg>\n');
  return parts.join('\n');
}

/** Synthesizes a structured Markdown Canvas Document from groups, cards, and edges. */
export function canvasToMarkdown(boardTitle: string, data: CanvasData): string {
  const out: string[] = [`# ${boardTitle}`, ''];
  const groups = data.nodes.filter((n): n is CanvasGroupNode => n.type === 'group').sort((a, b) => a.y - b.y || a.x - b.x);
  const cards = data.nodes.filter((n) => n.type !== 'group').sort((a, b) => a.y - b.y || a.x - b.x);
  const assigned = new Set<string>();

  const formatCard = (n: CanvasNode): string => {
    if (n.type === 'text') return n.text.trim() || '*(Empty card)*';
    if (n.type === 'file') return `- File: [${n.file.slice(n.file.lastIndexOf('/') + 1)}](${n.file})`;
    if (n.type === 'link') return `- Link: ${n.url}`;
    return '';
  };

  for (const g of groups) {
    out.push(`## ${g.label?.trim() || 'Section'}`, '');
    const members = cards.filter((c) => {
      const cx = c.x + c.width / 2;
      const cy = c.y + c.height / 2;
      return cx >= g.x && cx <= g.x + g.width && cy >= g.y && cy <= g.y + g.height;
    });
    for (const m of members) {
      assigned.add(m.id);
      out.push(formatCard(m), '');
    }
  }

  const loose = cards.filter((c) => !assigned.has(c.id));
  if (loose.length > 0) {
    if (groups.length > 0) out.push('## Notes & Cards', '');
    for (const c of loose) out.push(formatCard(c), '');
  }

  if (data.edges.length > 0) {
    const nodeLabel = new Map<string, string>();
    for (const n of data.nodes) {
      const lbl =
        n.type === 'text'
          ? n.text.split(/\r?\n/)[0]?.replace(/^#+\s*/, '').trim().slice(0, 40) || n.id
          : n.type === 'file'
            ? n.file
            : n.type === 'link'
              ? n.url
              : n.label || n.id;
      nodeLabel.set(n.id, lbl);
    }
    out.push('## Relationships', '');
    for (const e of data.edges) {
      const a = nodeLabel.get(e.fromNode) ?? e.fromNode;
      const b = nodeLabel.get(e.toNode) ?? e.toNode;
      out.push(`- **${a}** → **${b}**${e.label ? ` *(${e.label})*` : ''}`);
    }
    out.push('');
  }

  return out.join('\n');
}
