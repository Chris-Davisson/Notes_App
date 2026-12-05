import { describe, expect, it } from 'vitest';
import type { CanvasEdge, CanvasNode } from '../../contracts/canvas';
import {
  alignNodes,
  buildCanvasTemplate,
  canvasToMarkdown,
  canvasToSvg,
  cloneSubgraph,
  distributeNodes,
  layoutGrid,
  layoutLayered,
  layoutRadial,
  presentationFramesOf,
  snapRect,
} from '.';

const NODES: CanvasNode[] = [
  { id: 'a', type: 'text', text: '# Alpha', x: 100, y: 120, width: 200, height: 100, color: '1' },
  { id: 'b', type: 'text', text: '# Beta', x: 50, y: 300, width: 200, height: 100, color: '4' },
  { id: 'c', type: 'text', text: '# Gamma', x: 400, y: 500, width: 200, height: 100, color: '5' },
];

const EDGES: CanvasEdge[] = [
  { id: 'e1', fromNode: 'a', toNode: 'b', label: 'feeds' },
  { id: 'e2', fromNode: 'b', toNode: 'c', label: 'outputs' },
];

describe('canvas-layout', () => {
  it('snaps dragged rectangles to aligned edges and centers', () => {
    const res = snapRect({ x: 104, y: 296, width: 200, height: 100 }, [NODES[0]!, NODES[1]!], 8);
    expect(res.x).toBe(100);
    expect(res.y).toBe(300);
    expect(res.guides.length).toBe(2);
  });

  it('aligns and distributes multi-node selections accurately', () => {
    const aligned = alignNodes(NODES, 'left');
    expect(aligned).toEqual({ a: { x: 50, y: 120 }, b: { x: 50, y: 300 }, c: { x: 50, y: 500 } });

    const dist = distributeNodes(NODES, 'x');
    expect(dist.b!.x).toBe(50);
    expect(dist.c!.x).toBe(400);
    expect(dist.a!.x).toBe(225);
  });

  it('lays out DAGs, cyclic graphs, radial mind-maps, and grids without NaNs', () => {
    const lr = layoutLayered(NODES, EDGES, 'LR');
    expect(lr.a!.x).toBeLessThan(lr.b!.x);
    expect(lr.b!.x).toBeLessThan(lr.c!.x);

    // Cycle safety: c -> a
    const cyclic = layoutLayered(NODES, [...EDGES, { id: 'e3', fromNode: 'c', toNode: 'a' }], 'TB');
    expect(Object.values(cyclic).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);

    const radial = layoutRadial(NODES, EDGES);
    expect(Object.keys(radial).sort()).toEqual(['a', 'b', 'c']);

    const grid = layoutGrid(NODES);
    expect(Object.keys(grid).sort()).toEqual(['a', 'b', 'c']);
  });

  it('clones subgraphs with remapped internal edges, builds templates, and exports SVG & Markdown', () => {
    let n = 0;
    const cloned = cloneSubgraph(NODES, EDGES, new Set(['a', 'b']), { x: 20, y: 30 }, () => `id-${++n}`);
    expect(cloned.nodes.length).toBe(2);
    expect(cloned.edges).toEqual([{ id: 'id-3', fromNode: 'id-1', toNode: 'id-2', label: 'feeds' }]);

    let t = 0;
    const arch = buildCanvasTemplate('architecture', { x: 0, y: 0 }, () => `tpl-${++t}`);
    expect(arch.nodes.some((x) => x.type === 'group')).toBe(true);
    expect(presentationFramesOf(arch).length).toBe(3);

    const svg = canvasToSvg({ nodes: NODES, edges: EDGES }, {
      bg: 'black',
      cardBg: 'navy',
      cardBorder: 'gray',
      groupBg: 'transparent',
      groupBorder: 'gray',
      text: 'white',
      muted: 'silver',
      edge: 'cyan',
      presets: { '1': 'red', '4': 'green', '5': 'cyan' },
    });
    expect(svg).toContain('<svg');
    expect(svg).toContain('Alpha');

    const md = canvasToMarkdown('System Plan', { nodes: NODES, edges: EDGES });
    expect(md).toContain('# System Plan');
    expect(md).toContain('**Alpha** → **Beta** *(feeds)*');
  });
});
