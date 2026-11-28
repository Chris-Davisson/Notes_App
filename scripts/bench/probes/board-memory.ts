import type { Probe } from '../probe';
import { boardCentre, openBoard, settled } from './board-ui';
import { backgroundDoneMs } from './idle-cpu';

const SETTLE_MS = 2_000;
const PAN_STEPS = 40;
const PAN_STEP_PX = 60;
const EVENT_GAP_MS = 16;

/**
 * boardMemory: working set of every app process with the bench board open,
 * once the open-time background pass is done (steady state, not its peak) and
 * after a pan has mounted, previewed and dropped cards across the board, so
 * caches are warm. Counts private memory where the OS reports it (Windows:
 * what Task Manager shows), else the working set, which also counts shared
 * library pages once per process. Live HTML cards come in Phase 5, which
 * re-verifies this row.
 */
export const boardMemory: Probe = {
  row: 'boardMemory',
  async run({ app, page }) {
    const restore = await openBoard(page, { x: 0, y: 0, zoom: 1 });
    try {
      await backgroundDoneMs(app);
      const c = await boardCentre(page);
      await page.mouse.move(c.x, c.y);
      await page.mouse.down({ button: 'middle' });
      for (let i = 0; i < PAN_STEPS; i++) {
        await page.mouse.move(c.x - i * PAN_STEP_PX, c.y - i * (PAN_STEP_PX / 3));
        await page.waitForTimeout(EVENT_GAP_MS);
      }
      await page.mouse.up({ button: 'middle' });
      await settled(page);
      await page.waitForTimeout(SETTLE_MS);
      const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics());
      const kb = (m: (typeof metrics)[number]) => m.memory.privateBytes ?? m.memory.workingSetSize;
      const bytes = metrics.reduce((sum, m) => sum + kb(m) * 1024, 0);
      const measure = metrics.every((m) => m.memory.privateBytes !== undefined) ? 'private' : 'working set';
      console.log(`boardMemory (${measure}): ${metrics.map((m) => `${m.type} ${Math.round(kb(m) / 1024)} MB`).join(', ')}; working set ${Math.round(metrics.reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024)} MB`);
      return { bytes };
    } finally {
      await restore();
    }
  },
};
