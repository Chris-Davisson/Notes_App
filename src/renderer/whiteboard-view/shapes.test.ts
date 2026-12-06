import { describe, expect, it } from 'vitest';
import type { CanvasNode } from '../../contracts/canvas';
import { isOutline, SHAPES, shapeOf } from './shapes';

const base = { id: 'a', x: 0, y: 0, width: 10, height: 10 };

describe('shapeOf', () => {
  it('reads x-shape on text nodes only', () => {
    expect(shapeOf({ ...base, type: 'text', text: '', 'x-shape': 'ellipse' } as CanvasNode)).toBe('ellipse');
    expect(shapeOf({ ...base, type: 'text', text: '' } as CanvasNode)).toBeNull();
    expect(shapeOf({ ...base, type: 'file', file: 'a.png', 'x-shape': 'rect' } as CanvasNode)).toBeNull();
  });

  it('ignores unknown shapes', () => {
    expect(shapeOf({ ...base, type: 'text', text: '', 'x-shape': 'star' } as CanvasNode)).toBeNull();
  });

  it('marks only outlines as pass-through', () => {
    expect(SHAPES.filter((s) => isOutline(s.shape)).map((s) => s.shape)).toEqual(['rect', 'ellipse', 'diamond']);
  });
});
