import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getConfig } from '../../../src/shared/config';
import type { Probe } from '../probe';
import { pickNotesSized, revealInTree, timeOpen, waitForWorkspace } from './workspace-ui';

const KEYS = 200;
const BURST = 20;
const FROM_BYTES = 40 * 1024;
const UNDER_BYTES = 60 * 1024;
const TIMEOUT_MS = 10_000;

/**
 * keystrokeToPaint: 200 keystrokes typed into a line in the middle of the
 * screen of a note of about 50 KB in the Markdown view (Phase 8 decision 11),
 * keydown to the next animation frame, timed in the page from the event's own
 * timestamp, so a busy main thread counts (Phase 4 decision 13). Typed in
 * bursts with pauses just past `autosaveDebounceMs`, so autosave runs while the
 * next burst is typed. Gate: the 95th percentile; the maximum is reported. The
 * note's bytes are put back after.
 */
export const keystrokeToPaint: Probe = {
  row: 'keystrokeToPaint',
  async run({ app, page, workspace }) {
    const behavior = getConfig().behavior;
    await waitForWorkspace(page);
    const [note] = await pickNotesSized(page, FROM_BYTES, UNDER_BYTES, 1);
    if (!note) throw new Error('keystrokeToPaint: no note of about 50 KB in bench/');
    const absolute = join(workspace, ...note.path.split('/'));
    const original = await readFile(absolute);
    await revealInTree(page, note.path);
    await timeOpen(page, note.path);
    const editor = '[data-testid="pane-ready"] .md-view .cm-content[contenteditable="true"]';
    await page.waitForSelector(editor, { timeout: TIMEOUT_MS });
    // Caret at the end of the middle rendered line with text (CodeMirror renders the viewport only).
    await page.evaluate(`(() => {
      const ps = [...document.querySelectorAll(${JSON.stringify(`${editor} > .cm-line`)})].filter((p) => p.textContent.length > 0);
      const p = ps[Math.floor(ps.length / 2)];
      if (!p) throw new Error('no paragraph to type into');
      p.scrollIntoView({ block: 'center' });
      const range = document.createRange();
      range.selectNodeContents(p);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.querySelector(${JSON.stringify(editor)}).focus();
      window.__benchKeys = [];
      document.addEventListener('keydown', (e) => {
        const t0 = e.timeStamp;
        requestAnimationFrame(() => window.__benchKeys.push(performance.now() - t0));
      }, true);
    })()`);
    // Phase 6 decision 13: typing starts while the text index is still building on a cold open.
    const indexReady = () => app.evaluate(() => performance.getEntriesByName('text-index:ready').length > 0);
    const readyAtStart = await indexReady();
    try {
      for (let i = 0; i < KEYS; i += BURST) {
        for (let k = 0; k < BURST; k++) await page.keyboard.press(k % 6 === 5 ? 'Space' : 'KeyA');
        await page.waitForTimeout(behavior.autosaveDebounceMs + 50);
      }
      const times = (await page.evaluate('window.__benchKeys')) as number[];
      if (times.length < KEYS) throw new Error(`keystrokeToPaint: ${times.length} of ${KEYS} keystrokes timed`);
      times.sort((a, b) => a - b);
      const p95 = times[Math.floor(times.length * 0.95)]!;
      console.log(`keystrokeToPaint: ${times.length} keys in ${note.path} (${Math.round(note.size / 1024)} KB), median ${times[Math.floor(times.length / 2)]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times[times.length - 1]!.toFixed(1)} ms; text index ${readyAtStart ? 'already built' : (await indexReady()) ? 'built while typing' : 'still building at the end'}`);
      return { ms: p95 };
    } finally {
      // Let the typing reach disk, then put the note's bytes back; the clean buffer reloads.
      await page.waitForTimeout(behavior.autosaveDebounceMs + 1000);
      await writeFile(absolute, original);
    }
  },
};
