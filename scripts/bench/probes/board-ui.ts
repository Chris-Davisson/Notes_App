import type { Page } from 'playwright';
import { revealInTree, waitForWorkspace } from './workspace-ui';

/** Shared steps for the board probes (panZoom, boardMemory), driving whiteboard-view through its test ids. */
export const BOARD = 'bench.canvas';
const TIMEOUT_MS = 30_000;
/** The app-shell and whiteboard-view app-state keys the probes set and put back. */
const LAYOUT_KEY = 'pane.layout';
const VIEWPORT_KEY = `whiteboard.viewport:${BOARD}`;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

const invoke = (page: Page, channel: string, ...args: unknown[]) => page.evaluate(`window.notesApi.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(', ')})`);

/**
 * Opens the bench board at `viewport` and waits until every mounted card is at
 * full detail. Returns a function that puts the saved pane session back, so a
 * board probe never turns the next `coldStart` into a board restore.
 */
export async function openBoard(page: Page, viewport: Viewport): Promise<() => Promise<void>> {
  await waitForWorkspace(page);
  const { id } = (await invoke(page, 'access:getWorkspace')) as { id: string };
  const session = await invoke(page, 'appState:get', id, LAYOUT_KEY);
  await invoke(page, 'appState:set', id, VIEWPORT_KEY, viewport);
  await revealInTree(page, BOARD);
  await page.click(`.file-tree__row[data-path=${JSON.stringify(BOARD)}]`);
  await page.waitForSelector('[data-testid="whiteboard"]', { timeout: TIMEOUT_MS });
  await settled(page);
  return async () => {
    await invoke(page, 'appState:set', id, LAYOUT_KEY, session);
  };
}

/** Waits until no mounted card is still a placeholder (above `lowDetailZoom`) and two more frames have painted. */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(`new Promise((resolve, reject) => {
    const deadline = performance.now() + ${TIMEOUT_MS};
    const check = () => {
      const board = document.querySelector('[data-testid="whiteboard"]');
      const low = board && board.classList.contains('is-low-detail');
      if (board && (low || !board.querySelector('.wb-card.is-placeholder'))) requestAnimationFrame(() => requestAnimationFrame(resolve));
      else if (performance.now() > deadline) reject(new Error('board did not settle'));
      else requestAnimationFrame(check);
    };
    check();
  })`);
}

/** The board's centre in page coordinates. */
export async function boardCentre(page: Page): Promise<{ x: number; y: number }> {
  const box = await (await page.$('[data-testid="whiteboard"]'))!.boundingBox();
  if (!box) throw new Error('board not visible');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Starts recording requestAnimationFrame timestamps; the returned function stops and returns them. */
export async function recordFrames(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(`(() => {
    const frames = [];
    let stop = false;
    window.__benchFrames = { frames, stop: () => (stop = true) };
    const tick = (t) => {
      frames.push(t);
      if (!stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
  return async () => (await page.evaluate('(window.__benchFrames.stop(), window.__benchFrames.frames)')) as number[];
}
