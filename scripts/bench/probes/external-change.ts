import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import type { Probe } from '../probe';
import { pickNotes, revealInTree, timeOpen, waitForWorkspace } from './workspace-ui';

const NEW_FILE = 'zz-bench-external-change.md';
const TIMEOUT_MS = 10_000;
/** The watcher subscribes in the background after the tree shows (seconds on a large workspace); measure once it is live. */
const WATCHER_SETTLE_MS = 6_000;

/** externalChangeVisible: another process edits the open note and creates a file; worst of the two until on screen. */
export const externalChangeVisible: Probe = {
  row: 'externalChangeVisible',
  async run({ page, workspace }) {
    await waitForWorkspace(page);
    const [note] = await pickNotes(page, 10 * 1024, 1);
    if (!note) throw new Error('externalChangeVisible: no small note in bench/');
    await revealInTree(page, note);
    await timeOpen(page, note);
    await page.waitForTimeout(WATCHER_SETTLE_MS);
    const absolute = join(workspace, ...note.split('/'));
    const original = await readFile(absolute);
    const marker = `bench-marker-${Date.now()}`;
    try {
      const paneStart = Date.now();
      await writeFile(absolute, `${marker}\n${original.toString('utf8')}`);
      const paneMs = (await visibleAt(page, `document.querySelector('[data-testid="pane-ready"] .md-view .cm-content, [data-testid="pane-ready"] .code-view .view-lines, [data-testid="pane-ready"] .rich-doc')?.textContent?.includes(${JSON.stringify(marker)})`)) - paneStart;

      const treeStart = Date.now();
      await writeFile(join(workspace, NEW_FILE), '# external\n');
      // The new top-level file sorts last: keep the virtual list scrolled to the bottom until its row mounts.
      const row = `.file-tree__row[data-path=${JSON.stringify(NEW_FILE)}]`;
      const treeMs =
        (await visibleAt(page, `(() => { const s = document.querySelector('.file-tree__scroll'); s.scrollTop = s.scrollHeight; return !!document.querySelector(${JSON.stringify(row)}); })()`)) -
        treeStart;
      return { ms: Math.max(paneMs, treeMs) };
    } finally {
      await writeFile(absolute, original);
      await rm(join(workspace, NEW_FILE), { force: true });
    }
  },
};

/**
 * Date.now() in the page on the first frame where `condition` holds. Polls inside one evaluate:
 * the app CSP blocks the string eval that Playwright's waitForFunction relies on.
 */
async function visibleAt(page: Page, condition: string): Promise<number> {
  const result = (await page.evaluate(`new Promise((resolve) => {
    const deadline = performance.now() + ${TIMEOUT_MS};
    const check = () => {
      if (${condition}) resolve(Date.now());
      else if (performance.now() > deadline) resolve(null);
      else requestAnimationFrame(check);
    };
    check();
  })`)) as number | null;
  if (result === null) throw new Error(`externalChangeVisible: not visible within ${TIMEOUT_MS} ms`);
  return result;
}
