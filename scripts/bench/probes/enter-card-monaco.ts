import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Probe } from '../probe';
import { BOARD, boardCentre, openBoard } from './board-ui';

const RUNS = 5;
const ZOOM = 0.8;

/**
 * enterCardMonaco: double-click a code card on the bench board to its Monaco
 * editor mounted and focused (Phase 3 decision 8). Median of several cards,
 * after one warm-up entry that also loads Monaco.
 */
export const enterCardMonaco: Probe = {
  row: 'enterCardMonaco',
  async run({ page, workspace }) {
    const board = JSON.parse(readFileSync(join(workspace, BOARD), 'utf8')) as { nodes: { id: string; file?: string; x: number; y: number; width: number; height: number }[] };
    const cards = board.nodes.filter((n) => /\.(js|css)$/.test(n.file ?? '')).slice(0, RUNS + 1);
    if (cards.length < RUNS + 1) throw new Error('enterCardMonaco: the bench board has too few code cards; run `npm run bench:generate`');
    const first = cards[0]!;
    // The viewport puts the first code card near the top left, so the next ones in its row are on screen too.
    const restore = await openBoard(page, { x: -first.x * ZOOM + 40, y: -first.y * ZOOM + 80, zoom: ZOOM });
    try {
      await boardCentre(page);
      const times: number[] = [];
      for (const [i, card] of cards.entries()) {
        const ms = (await page.evaluate(`(async () => {
          const el = document.querySelector('[data-testid="whiteboard"] [data-node-id=' + JSON.stringify(${JSON.stringify(card.id)}) + '] .wb-file__body');
          if (!el) throw new Error('card not mounted: ${card.id}');
          const start = performance.now();
          el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
          await new Promise((resolve) => {
            const check = () => {
              const active = document.activeElement;
              if (active && active.closest('[data-testid="card-editor"]') && document.querySelector('[data-testid="card-editor"] .view-lines')) resolve();
              else requestAnimationFrame(check);
            };
            check();
          });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return performance.now() - start;
        })()`)) as number;
        if (i > 0) times.push(ms);
        await page.keyboard.press('Escape');
        await page.waitForSelector('[data-testid="card-editor"]', { state: 'detached' });
      }
      times.sort((a, b) => a - b);
      return { ms: times[Math.floor(times.length / 2)]! };
    } finally {
      await restore();
    }
  },
};
