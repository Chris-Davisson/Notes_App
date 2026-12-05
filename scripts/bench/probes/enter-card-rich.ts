import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Probe } from '../probe';
import { BOARD, boardCentre, openBoard } from './board-ui';

const RUNS = 5;
const ZOOM = 0.5;
/** A board area every window shows, in page pixels, from the viewport's top-left offset. */
const SCREEN = { width: 800, height: 500 };

/**
 * enterCardRich: double-click a note card on the bench board to its editor
 * mounted and focused: the Markdown editor since Phase 8 decision 5 (the rich
 * editor past its gate before it, Phase 4 decisions 12, 13). Median of several
 * cards, after one warm-up entry that also loads the editor's chunk.
 */
export const enterCardRich: Probe = {
  row: 'enterCardRich',
  async run({ page, workspace }) {
    const board = JSON.parse(readFileSync(join(workspace, BOARD), 'utf8')) as { nodes: { id: string; file?: string; x: number; y: number }[] };
    const notes = board.nodes.filter((n) => /\.md$/.test(n.file ?? ''));
    const first = notes[0];
    // The viewport puts the first note card near the top left; the cards measured are the note cards within a screenful of it.
    const cards = first ? notes.filter((n) => n.x >= first.x && n.y >= first.y && (n.x - first.x) * ZOOM < SCREEN.width && (n.y - first.y) * ZOOM < SCREEN.height).slice(0, RUNS + 1) : [];
    if (!first || cards.length < RUNS + 1) throw new Error('enterCardRich: the bench board has too few note cards near each other');
    const restore = await openBoard(page, { x: -first.x * ZOOM + 40, y: -first.y * ZOOM + 80, zoom: ZOOM });
    const times: number[] = [];
    try {
      await boardCentre(page);
      for (const [i, card] of cards.entries()) {
        const ms = (await page.evaluate(`(async () => {
          const el = document.querySelector('[data-testid="whiteboard"] [data-node-id=' + JSON.stringify(${JSON.stringify(card.id)}) + '] .wb-file__body');
          if (!el) throw new Error('card not mounted: ${card.id}');
          const start = performance.now();
          el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
          await new Promise((resolve) => {
            const check = () => {
              const active = document.activeElement;
              const editor = document.querySelector('[data-testid="card-editor"] .md-view .cm-content, [data-testid="card-editor"] .rich-doc.ProseMirror, [data-testid="card-editor"] .code-view .view-lines');
              const ready = editor && (editor.classList.contains('view-lines') || editor.getAttribute('contenteditable') === 'true');
              if (ready && active && active.closest('[data-testid="card-editor"]')) resolve();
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
    } finally {
      await restore();
    }
    times.sort((a, b) => a - b);
    return { ms: times[Math.floor(times.length / 2)]! };
  },
};
