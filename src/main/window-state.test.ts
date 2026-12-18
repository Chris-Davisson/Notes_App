import { describe, expect, it } from 'vitest';
import { DEFAULT_WINDOW, placeWindow } from './window-state';

const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const external = { x: 1512, y: 0, width: 2560, height: 1415 };

describe('window placement', () => {
  it('keeps a saved place that is still on a display, with its maximized state', () => {
    expect(placeWindow({ x: 1700, y: 100, width: 1200, height: 800, maximized: true }, [laptop, external]))
      .toEqual({ x: 1700, y: 100, width: 1200, height: 800, maximized: true });
  });

  it('shrinks and nudges a window that no longer fits its display', () => {
    expect(placeWindow({ x: 400, y: 600, width: 2400, height: 1300 }, [laptop]))
      .toEqual({ x: 0, y: 25, width: 1512, height: 920 });
  });

  it('centres the saved size on the main display when its display is gone', () => {
    expect(placeWindow({ x: 2000, y: 100, width: 1200, height: 800 }, [laptop])).toEqual({ width: 1200, height: 800 });
    // Only a sliver of the title bar would show: not on that display.
    expect(placeWindow({ x: 1480, y: 100, width: 1200, height: 800 }, [laptop])).toEqual({ width: 1200, height: 800 });
  });

  it('falls back to the default for missing or unusable state', () => {
    for (const saved of [null, 'x', {}, { width: 50, height: 50 }, { width: Number.NaN, height: 800 }]) {
      expect(placeWindow(saved, [laptop])).toEqual(DEFAULT_WINDOW);
    }
  });
});
