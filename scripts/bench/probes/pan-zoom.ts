import type { Probe } from '../probe';
import { boardCentre, liveCardsMounted, liveCardsViewport, openBoard, recordFrames, settled } from './board-ui';

/** Input pacing: one event per display frame, like a trackpad or a fast wheel. */
const EVENT_GAP_MS = 16;
const WHEEL_NOTCH = 100;
const ZOOM_NOTCHES = 14;
const PAN_STEPS = 90;
const PAN_STEP_PX = 24;
const TRACKPAD = { dx: 18.5, dy: 7.25 };

/**
 * panZoom: frame times on the 1,000-card bench board, starting over its live
 * cards (Phase 5 decision 37), while it is zoomed out past `lowDetailZoom` and
 * back in with the wheel, dragged across with the middle button, and panned
 * with trackpad-style scrolls. fps is whole frames per second at the median
 * frame time; frameMs is the longest frame. Prints how many live cards were
 * mounted at the start.
 */
export const panZoom: Probe = {
  row: 'panZoom',
  async run({ page, workspace }) {
    const view = liveCardsViewport(workspace);
    const restore = await openBoard(page, view);
    try {
      const mounted = await liveCardsMounted(page);
      if (mounted === 0) throw new Error('panZoom: no live card mounted over the live-card viewport');
      const c = await boardCentre(page);
      await page.mouse.move(c.x, c.y);
      const stop = await recordFrames(page);
      const wait = () => page.waitForTimeout(EVENT_GAP_MS);
      for (const dir of [1, -1, 1, -1]) {
        for (let i = 0; i < ZOOM_NOTCHES; i++) {
          await page.mouse.wheel(0, dir * WHEEL_NOTCH);
          await wait();
        }
      }
      await page.mouse.down({ button: 'middle' });
      for (let i = 0; i < PAN_STEPS; i++) {
        await page.mouse.move(c.x - (i % 30) * PAN_STEP_PX, c.y - (i % 30) * (PAN_STEP_PX / 2));
        await wait();
      }
      await page.mouse.up({ button: 'middle' });
      for (let i = 0; i < PAN_STEPS; i++) {
        await page.mouse.wheel(TRACKPAD.dx, TRACKPAD.dy);
        await wait();
      }
      const frames = await stop();
      await settled(page);
      const deltas = frames.slice(1).map((t, i) => t - frames[i]!);
      if (deltas.length < 10) throw new Error('panZoom: too few frames recorded');
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)]!;
      const longest = sorted[sorted.length - 1]!;
      const slow = deltas.filter((d) => d > median * 1.5).length;
      console.log(`panZoom (${mounted} live cards mounted at the start): ${deltas.length} frames, median ${median.toFixed(1)} ms, ${slow} over 1.5× the median, longest ${longest.toFixed(1)} ms`);
      return { fps: Math.round(1000 / median), frameMs: longest };
    } finally {
      await restore();
    }
  },
};
