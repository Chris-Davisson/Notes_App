import { describe, expect, it } from 'vitest';
import { parseFootprint } from './board-memory';

describe('boardMemory on macOS', () => {
  it('reads phys_footprint from footprint output, whatever the unit', () => {
    const out = (v: string) => `  10 MB    1728 KB      1056 KB       8697    TOTAL\n\nAuxiliary data:\n    phys_footprint: ${v}\n    phys_footprint_peak: 61 MB\n`;
    expect(parseFootprint(out('10 MB'))).toBe(10 * 1024 ** 2);
    expect(parseFootprint(out('512 KB'))).toBe(512 * 1024);
    expect(parseFootprint(out('1.5 GB'))).toBe(1.5 * 1024 ** 3);
    expect(parseFootprint('no such process')).toBeNull();
  });
});
