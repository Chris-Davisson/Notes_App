import { describe, expect, it } from 'vitest';
import { boundsOf, containsCenter, edgePath, fitViewport, intersects, nearestSide, pickSides, resized, scaled, visibleRect, zoomAt } from './geometry';

const r = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

describe('whiteboard geometry', () => {
  it('picks facing sides, keeping the file’s sides while they still face', () => {
    expect(pickSides(r(0, 0), r(300, 0))).toEqual({ fromSide: 'right', toSide: 'left' });
    expect(pickSides(r(300, 0), r(0, 0))).toEqual({ fromSide: 'left', toSide: 'right' });
    expect(pickSides(r(0, 0), r(0, 300))).toEqual({ fromSide: 'bottom', toSide: 'top' });
    // Diagonal with room on both axes: the preferred pair stands.
    expect(pickSides(r(0, 0), r(300, 300), 'bottom', 'left')).toEqual({ fromSide: 'bottom', toSide: 'left' });
    // The preferred side no longer faces: re-routed.
    expect(pickSides(r(300, 0), r(0, 0), 'right', 'left')).toEqual({ fromSide: 'left', toSide: 'right' });
  });

  it('draws a curve whose bounds hold its ends and control points', () => {
    const p = edgePath({ x: 0, y: 0 }, 'right', { x: 200, y: 100 }, 'left');
    expect(p.d.startsWith('M 0 0 C ')).toBe(true);
    expect(p.label.x).toBeCloseTo(100);
    expect(p.bounds.x).toBe(0);
    expect(p.bounds.x + p.bounds.width).toBeGreaterThanOrEqual(200);
  });

  it('resizes from any handle without going under the minimum', () => {
    const min = { width: 40, height: 20 };
    expect(resized(r(0, 0), 'se', 10, 10, min)).toEqual(r(0, 0, 110, 60));
    expect(resized(r(0, 0), 'nw', 10, 10, min)).toEqual(r(10, 10, 90, 40));
    expect(resized(r(0, 0), 'w', 500, 0, min)).toEqual(r(60, 0, 40, 50));
  });

  it('scales from the side opposite the handle, keeping a corner’s aspect, never under the minimum', () => {
    const min = { width: 40, height: 20 };
    expect(scaled(r(0, 0), 'se', 2, min)).toEqual(r(0, 0, 200, 100));
    expect(scaled(r(0, 0), 'nw', 2, min)).toEqual(r(-100, -50, 200, 100));
    expect(scaled(r(0, 0), 'e', 2, min)).toEqual(r(0, 0, 200, 50));
    expect(scaled(r(0, 0), 'n', 0.5, min)).toEqual(r(0, 25, 100, 25));
    // Shrinking a corner stops where one side meets the minimum, so the aspect holds.
    expect(scaled(r(0, 0), 'se', 0.1, min)).toEqual(r(0, 0, 40, 20));
  });

  it('zooms around a point and fits content', () => {
    const vp = zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 100 }, 2);
    expect(vp).toEqual({ x: -100, y: -100, zoom: 2 });
    const fit = fitViewport(r(0, 0, 1000, 500), { width: 500, height: 500 }, 0.1, 1);
    expect(fit.zoom).toBe(0.5);
    expect(fit.x).toBe(0);
    expect(fitViewport(r(0, 0, 10, 10), { width: 500, height: 500 }, 0.1, 1).zoom).toBe(1);
  });

  it('culls by a margin in screen pixels', () => {
    const view = visibleRect({ x: 0, y: 0, zoom: 0.5 }, { width: 100, height: 100 }, 50);
    expect(view).toEqual({ x: -100, y: -100, width: 400, height: 400 });
    expect(intersects(view, r(250, 250))).toBe(true);
    expect(intersects(view, r(301, 0))).toBe(false);
  });

  it('measures bounds, containment and the nearest side', () => {
    expect(boundsOf([r(0, 0), r(200, 100)], 10)).toEqual({ x: -10, y: -10, width: 320, height: 170 });
    expect(boundsOf([])).toBeNull();
    expect(containsCenter(r(0, 0, 500, 500), r(400, 400))).toBe(true);
    expect(containsCenter(r(0, 0, 500, 500), r(460, 0))).toBe(false);
    expect(nearestSide(r(0, 0), { x: 98, y: 20 })).toBe('right');
  });
});

describe('board culling', () => {
  it('covers the viewport plus the margin, and stays the same while a pan stays in one cell', async () => {
    const { cullRect } = await import('./InfiniteCanvas');
    const size = { width: 1000, height: 800 };
    const a = cullRect({ x: -100, y: -100, zoom: 1 }, size, 400)!;
    expect(a[0]).toBeLessThanOrEqual(100 - 400);
    expect(a[0] + a[2]).toBeGreaterThanOrEqual(1100 + 400);
    expect(cullRect({ x: -150, y: -130, zoom: 1 }, size, 400)).toEqual(a);
    const zoomed = cullRect({ x: 0, y: 0, zoom: 0.5 }, size, 400)!;
    expect(zoomed[0]).toBeLessThanOrEqual(-800);
    expect(zoomed[0] + zoomed[2]).toBeGreaterThanOrEqual(2800);
    expect(cullRect({ x: 0, y: 0, zoom: 1 }, null, 400)).toBeNull();
  });
});

describe('sparse boards', () => {
  it('scales detail by cards over the budget, groups not counted', async () => {
    const { sparsenessOf } = await import('./InfiniteCanvas');
    const card = { id: 'a', type: 'text' as const, text: '', ...r(0, 0) };
    const group = { id: 'g', type: 'group' as const, ...r(0, 0) };
    expect(sparsenessOf(Array(50).fill(card), 100)).toBe(0.5);
    expect(sparsenessOf([...Array(10).fill(card), ...Array(500).fill(group)], 100)).toBe(0.1);
    expect(sparsenessOf(Array(300).fill(card), 100)).toBe(1);
    expect(sparsenessOf([], 100)).toBe(1 / 16);
  });
});
