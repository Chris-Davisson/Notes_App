import type { Probe } from '../probe';
import { pickNotes, pickNotesSized, revealInTree, timeOpen, waitForWorkspace } from './workspace-ui';

const UNDER_BYTES = 100 * 1024;
const RUNS = 5;
/** The ungated large-note report takes a note between this and the limit. */
const LARGE_FROM_BYTES = 90 * 1024;

/**
 * openNote: click a note under 100 KB in the tree to its editor painted (the
 * Markdown view since Phase 8). Median of several notes, after one warm-up open.
 * Also reports, ungated, one note just under the limit (Phase 4 decision 13).
 */
export const openNote: Probe = {
  row: 'openNote',
  async run({ page }) {
    await waitForWorkspace(page);
    const notes = await pickNotes(page, UNDER_BYTES, RUNS + 1);
    if (notes.length < RUNS + 1) throw new Error('openNote: not enough small notes in bench/');
    const times: number[] = [];
    for (const [i, note] of notes.entries()) {
      await revealInTree(page, note);
      const ms = await timeOpen(page, note);
      if (i > 0) times.push(ms); // The first open also loads the editor's chunk.
    }
    times.sort((a, b) => a - b);
    const [large] = await pickNotesSized(page, LARGE_FROM_BYTES, UNDER_BYTES, 1);
    if (large) {
      await revealInTree(page, large.path);
      console.log(`openNote: ${large.path} (${Math.round(large.size / 1024)} KB) opened in ${(await timeOpen(page, large.path)).toFixed(1)} ms (reported, not gated)`);
    }
    return { ms: times[Math.floor(times.length / 2)]! };
  },
};
