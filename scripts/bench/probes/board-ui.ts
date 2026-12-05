import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

/** Files a board card shows live (whiteboard-view's `isLiveCard`): pages, PDFs, video. The bench board has no YouTube links. */
const LIVE_FILE = /\.(html?|pdf|mp4|webm|mov|m4v)$/i;
/** Above `lowDetailZoom`, so every card in view is at full detail and the live ones run. */
const LIVE_ZOOM = 0.5;
/** A board area every window shows, in page pixels, from the viewport's top-left offset (as `enterCardRich`). */
const SCREEN = { width: 800, height: 500 };
const OFFSET = { x: 40, y: 80 };

/**
 * The viewport over the most live cards the bench board fits in one screen
 * area (Phase 5 decision 37): `boardMemory` and `panZoom` measure the board
 * with its pages, PDFs and video running. Read from the board, so the bench
 * board does not change.
 */
export function liveCardsViewport(workspace: string): Viewport & { cards: number } {
  const board = JSON.parse(readFileSync(join(workspace, BOARD), 'utf8')) as { nodes: { file?: string; x: number; y: number; width: number; height: number }[] };
  const live = board.nodes.filter((n) => LIVE_FILE.test(n.file ?? ''));
  if (live.length === 0) throw new Error('the bench board has no live cards');
  const w = SCREEN.width / LIVE_ZOOM;
  const h = SCREEN.height / LIVE_ZOOM;
  let best = { x: live[0]!.x, y: live[0]!.y, cards: 0 };
  for (const origin of live) {
    const cards = live.filter((n) => n.x >= origin.x && n.y >= origin.y && n.x + n.width <= origin.x + w && n.y + n.height <= origin.y + h).length;
    if (cards > best.cards) best = { x: origin.x, y: origin.y, cards };
  }
  return { x: -best.x * LIVE_ZOOM + OFFSET.x, y: -best.y * LIVE_ZOOM + OFFSET.y, zoom: LIVE_ZOOM, cards: best.cards };
}

/** Live cards mounted and running on the open board: page and PDF frames, and videos. */
export async function liveCardsMounted(page: Page): Promise<number> {
  return (await page.evaluate(`document.querySelectorAll('[data-testid="whiteboard"] iframe, [data-testid="whiteboard"] video').length`)) as number;
}
