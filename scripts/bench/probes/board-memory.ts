import { execFileSync } from 'node:child_process';
import type { Probe } from '../probe';
import { boardCentre, liveCardsMounted, liveCardsViewport, openBoard, settled } from './board-ui';
import { backgroundDoneMs } from './idle-cpu';

const SETTLE_MS = 2_000;
const PAN_STEPS = 40;
const PAN_STEP_PX = 60;
const EVENT_GAP_MS = 16;

/**
 * boardMemory: working set of every app process with the bench board open
 * over its live cards (pages, PDFs, video running; Phase 5 decision 37), once
 * the open-time background pass is done (steady state, not its peak) and after
 * a pan away and back has mounted, previewed and dropped cards, so caches are
 * warm. Counts each process's own memory: private bytes on Windows (what Task
 * Manager shows), the physical footprint on macOS (what Activity Monitor's
 * Memory column shows, from `footprint`), else the working set, which also
 * counts shared library pages once per process. Prints how many live cards
 * were mounted.
 */
export const boardMemory: Probe = {
  row: 'boardMemory',
  async run({ app, page, workspace }) {
    const view = liveCardsViewport(workspace);
    const restore = await openBoard(page, view);
    try {
      await backgroundDoneMs(app);
      const c = await boardCentre(page);
      await page.mouse.move(c.x, c.y);
      await page.mouse.down({ button: 'middle' });
      // Away and back: the board ends where it started, over the live cards.
      for (const i of [...Array(PAN_STEPS).keys(), ...[...Array(PAN_STEPS).keys()].reverse()]) {
        await page.mouse.move(c.x - i * PAN_STEP_PX, c.y - i * (PAN_STEP_PX / 3));
        await page.waitForTimeout(EVENT_GAP_MS);
      }
      await page.mouse.up({ button: 'middle' });
      await settled(page);
      await page.waitForTimeout(SETTLE_MS);
      const mounted = await liveCardsMounted(page);
      if (mounted === 0) throw new Error('boardMemory: no live card mounted over the live-card viewport');
      const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics());
      const footprints = process.platform === 'darwin' ? metrics.map((m) => footprintBytes(m.pid)) : [];
      const own = metrics.map((m, i) => footprints[i] ?? (m.memory.privateBytes ?? m.memory.workingSetSize) * 1024);
      const bytes = own.reduce((sum, b) => sum + b, 0);
      const measure = footprints.length && footprints.every((b) => b !== null) ? 'footprint' : metrics.every((m) => m.memory.privateBytes !== undefined) ? 'private' : 'working set';
      const mb = (b: number) => Math.round(b / 1024 / 1024);
      console.log(`boardMemory (${measure}, ${mounted} live cards mounted of ${view.cards} placed in view): ${metrics.map((m, i) => `${m.type} ${mb(own[i]!)} MB`).join(', ')}; working set ${Math.round(metrics.reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024)} MB`);
      return { bytes };
    } finally {
      await restore();
    }
  },
};

const UNITS: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };

/** `phys_footprint` from macOS's `footprint` output, in bytes; null when absent. */
export function parseFootprint(output: string): number | null {
  const m = /phys_footprint:\s*([\d.]+)\s*(B|KB|MB|GB)\b/.exec(output);
  return m ? Number(m[1]) * UNITS[m[2]!]! : null;
}

/** A process's physical footprint on macOS, or null when `footprint` cannot read it. */
function footprintBytes(pid: number): number | null {
  try {
    return parseFootprint(execFileSync('footprint', [String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}
