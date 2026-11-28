import { describe, expect, it } from 'vitest';
import { detectFormat, parseCanvas, serializeCanvas } from '.';

const SPEC_EXAMPLE = {
  nodes: [
    { id: 't1', type: 'text', text: 'Hello', x: 0, y: 0, width: 200, height: 100, 'x-view': 'card' },
    { id: 'f1', type: 'file', file: 'notes/a b.md', subpath: '#Intro', x: 300, y: 0, width: 200, height: 100, color: '2' },
    { id: 'l1', type: 'link', url: 'https://jsoncanvas.org', x: 0, y: 200, width: 200, height: 100 },
    { id: 'g1', type: 'group', label: 'Group', x: -20, y: -20, width: 600, height: 400 },
    { id: 'bad', type: 'mystery', x: 1 },
  ],
  edges: [
    { id: 'e1', fromNode: 't1', fromSide: 'right', toNode: 'f1', toEnd: 'arrow', label: 'see' },
    { id: 'e2', fromNode: 't1' },
  ],
  'x-app': { zoom: 1 },
};

describe('canvas-format', () => {
  it('parses JSON Canvas 1.0, keeping invalid nodes and unknown fields in the file object', () => {
    const r = parseCanvas(JSON.stringify(SPEC_EXAMPLE, null, '\t'));
    if (!r.ok) throw new Error(r.error);
    expect(r.canvas.data.nodes.map((n) => n.id)).toEqual(['t1', 'f1', 'l1', 'g1']);
    expect(r.canvas.data.edges.map((e) => e.id)).toEqual(['e1']);
    expect(r.canvas.root).toEqual(SPEC_EXAMPLE);
    expect(r.canvas.data.nodes[0]).toBe((r.canvas.root.nodes as unknown[])[0]);
  });

  it('locates each file node path exactly, escapes included', () => {
    const text = JSON.stringify({ nodes: [{ id: 'q', type: 'file', file: 'say "hi"\\ü.md', x: 0, y: 0, width: 1, height: 1 }] }, null, 2);
    const r = parseCanvas(text);
    if (!r.ok) throw new Error(r.error);
    const [ref] = r.canvas.fileRefs;
    expect(ref).toMatchObject({ nodeId: 'q', file: 'say "hi"\\ü.md' });
    expect(JSON.parse(text.slice(ref!.range.start, ref!.range.end))).toBe('say "hi"\\ü.md');
  });

  it('writes back byte for byte in the file own style: tabs, spaces, minified, CRLF', () => {
    for (const text of [
      JSON.stringify(SPEC_EXAMPLE, null, '\t') + '\n',
      JSON.stringify(SPEC_EXAMPLE, null, 2),
      JSON.stringify(SPEC_EXAMPLE),
      JSON.stringify(SPEC_EXAMPLE, null, 4).replace(/\n/g, '\r\n') + '\r\n',
    ]) {
      const r = parseCanvas(text);
      if (!r.ok) throw new Error(r.error);
      expect(serializeCanvas(r.canvas.root, r.canvas.format)).toBe(text);
    }
    expect(detectFormat('{}')).toEqual({ indent: '', eol: '\n', finalNewline: false });
  });

  it('rejects invalid JSON without throwing, and treats "__proto__" as data', () => {
    expect(parseCanvas('{"nodes": [}').ok).toBe(false);
    expect(parseCanvas('[1, 2]').ok).toBe(false);
    const r = parseCanvas('{"__proto__": {"polluted": true}, "nodes": []}');
    expect(r.ok && Object.getPrototypeOf(r.canvas.root)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('parses fast without file positions to the same data, and refuses nodes or edges that are not lists', () => {
    const text = JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'x.md', x: 0, y: 0, width: 1, height: 1 }], edges: [], '__proto__': { polluted: true } });
    const slow = parseCanvas(text);
    const fast = parseCanvas(text, { fileRefs: false });
    expect(fast.ok && slow.ok && fast.canvas.data).toEqual(slow.ok && slow.canvas.data);
    expect(fast.ok && fast.canvas.fileRefs).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parseCanvas('{"nodes": {}}', { fileRefs: false })).toEqual({ ok: false, error: '"nodes" must be a list' });
    expect(parseCanvas('{"edges": 3}')).toEqual({ ok: false, error: '"edges" must be a list' });
  });
});
