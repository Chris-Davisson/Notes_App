import type { ElectronApplication } from 'playwright';
import type { Probe } from '../probe';

const SETTLE_MS = 5_000;
const SAMPLE_MS = 10_000;
const BACKGROUND_TIMEOUT_MS = 120_000;
const POLL_MS = 100;

/**
 * idleCpu: total CPU across every app process over a quiet window, nothing focused.
 * Idle starts after the open-time background pass (scanner contents, history
 * baseline), which `indexOnOpen` budgets on its own; the probe prints how long it took.
 */
export const idleCpu: Probe = {
  row: 'idleCpu',
  async run({ app, page }) {
    console.log(`idleCpu: background pass done ${await backgroundDoneMs(app)} ms after process creation`);
    await page.evaluate('document.activeElement?.blur()');
    await page.waitForTimeout(SETTLE_MS);
    // percentCPUUsage is measured since the previous getAppMetrics call.
    await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics());
    await page.waitForTimeout(SAMPLE_MS);
    const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics());
    const cpuPercent = metrics.reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0);
    return { cpuPercent };
  },
};

/** Waits for main's `workspace:background` mark (src/main/workspace.ts). */
export async function backgroundDoneMs(app: ElectronApplication): Promise<number> {
  const deadline = Date.now() + BACKGROUND_TIMEOUT_MS;
  for (;;) {
    const at = await app.evaluate(() => {
      const mark = performance.getEntriesByName('workspace:background')[0];
      return mark ? performance.timeOrigin + mark.startTime - (process.getCreationTime() ?? performance.timeOrigin) : null;
    });
    if (at !== null) return Math.round(at);
    if (Date.now() > deadline) throw new Error('idleCpu: the background pass did not finish');
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
