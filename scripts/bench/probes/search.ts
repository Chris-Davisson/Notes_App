import type { ElectronApplication, Page } from 'playwright';
import type { Probe } from '../probe';
import { waitForWorkspace } from './workspace-ui';

const READY_TIMEOUT_MS = 120_000;
const POLL_MS = 50;
/** Words from the generator's vocabulary (scripts/bench/generate.ts), so every query has hits. */
const QUERIES = ['budget', 'render queue', 'histo', 'canvas agent', 'merge', 'signal', 'track', 'design plan', 'cach', 'review'];

/** Epoch ms of main's `text-index:ready` mark, measured from process creation. */
async function readyMs(app: ElectronApplication, during?: () => Promise<void>): Promise<number> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const at = await app.evaluate(() => {
      const mark = performance.getEntriesByName('text-index:ready')[0];
      return mark ? performance.timeOrigin + mark.startTime - (process.getCreationTime() ?? performance.timeOrigin) : null;
    });
    if (at !== null) return Math.round(at);
    if (Date.now() > deadline) throw new Error('the text index did not finish');
    if (during) await during();
    else await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/**
 * indexOnOpen: process creation to the text index holding every text file in
 * bench/ (main's `text-index:ready` mark). While it builds, the probe times a
 * round trip to main and a frame in the renderer, and fails if either stalls:
 * interaction is never blocked (Phase 6 decision 1).
 */
export const indexOnOpen: Probe = {
  row: 'indexOnOpen',
  async run({ app, page }) {
    await waitForWorkspace(page);
    let worstIpc = 0;
    let worstFrame = 0;
    const ms = await readyMs(app, async () => {
      const [ipc, frame] = (await page.evaluate(`(async () => {
        const t0 = performance.now();
        await window.notesApi.invoke('ops:list');
        const ipc = performance.now() - t0;
        const t1 = performance.now();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return [ipc, performance.now() - t1];
      })()`)) as [number, number];
      worstIpc = Math.max(worstIpc, ipc);
      worstFrame = Math.max(worstFrame, frame);
    });
    console.log(`indexOnOpen: worst IPC round trip ${worstIpc.toFixed(1)} ms, worst two-frame wait ${worstFrame.toFixed(1)} ms while indexing`);
    if (worstIpc > 250 || worstFrame > 250) throw new Error(`indexOnOpen: interaction stalled while indexing (IPC ${worstIpc.toFixed(0)} ms, frames ${worstFrame.toFixed(0)} ms)`);
    return { ms };
  },
};

/**
 * searchFirstResults: the last keystroke of a query to its result rows painted,
 * with the index built. Median of ten queries, after one warm-up.
 */
export const searchFirstResults: Probe = {
  row: 'searchFirstResults',
  async run({ app, page }) {
    await waitForWorkspace(page);
    await readyMs(app);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+F' : 'Control+Shift+F');
    const input = page.locator('[data-testid="search-input"]');
    await input.waitFor();
    const times: number[] = [];
    for (const [i, query] of ['board', ...QUERIES].entries()) {
      await input.fill(query.slice(0, -1));
      await waitShown(page, query.slice(0, -1));
      const ms = await timeKey(page, query);
      if (i > 0) times.push(ms);
    }
    times.sort((a, b) => a - b);
    console.log(`searchFirstResults: ${times.map((t) => t.toFixed(1)).join(', ')} ms`);
    return { ms: times[Math.floor(times.length / 2)]! };
  },
};

async function waitShown(page: Page, query: string): Promise<void> {
  const q = JSON.stringify(query.trim());
  // A string evaluate, not waitForFunction: the app's CSP refuses the eval that waitForFunction needs.
  await page.evaluate(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('results for ' + ${q} + ' not shown')), 10000);
    const check = () => {
      if (${q} !== '' && document.querySelector('.search-view__results')?.getAttribute('data-query') !== ${q}) return requestAnimationFrame(check);
      clearTimeout(timer);
      resolve();
    };
    check();
  })`);
}

/** Types the query's last character and waits, every frame, for rows of the full query to be painted. */
async function timeKey(page: Page, query: string): Promise<number> {
  const q = JSON.stringify(query);
  const last = JSON.stringify(query.slice(-1));
  return (await page.evaluate(`new Promise((resolve, reject) => {
    const input = document.querySelector('[data-testid="search-input"]');
    const timer = setTimeout(() => reject(new Error('no results for ' + ${q})), 10000);
    const t0 = performance.now();
    // The events a keystroke sends React's onChange.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, input.value + ${last});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const check = () => {
      const shown = document.querySelector('.search-view__results');
      if (shown?.getAttribute('data-query') !== ${q} || !shown.querySelector('[data-testid="search-hit"]')) return requestAnimationFrame(check);
      clearTimeout(timer);
      requestAnimationFrame(() => resolve(performance.now() - t0));
    };
    check();
  })`)) as number;
}
