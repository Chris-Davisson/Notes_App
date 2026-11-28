import { describe, expect, it } from 'vitest';
import { clampSidebarWidth } from './sidebar-width';

describe('sidebar width', () => {
  it('stays in its range, rounds, and leaves the main area its minimum', () => {
    expect(clampSidebarWidth(300.4, 2000, [180, 640], 160)).toBe(300);
    expect(clampSidebarWidth(50, 2000, [180, 640], 160)).toBe(180);
    expect(clampSidebarWidth(900, 2000, [180, 640], 160)).toBe(640);
    expect(clampSidebarWidth(600, 700, [180, 640], 160)).toBe(540);
    expect(clampSidebarWidth(600, 250, [180, 640], 160)).toBe(180);
  });
});
