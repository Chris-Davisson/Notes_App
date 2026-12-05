import type { Page } from 'playwright';
import type { FileStat } from '../../../src/contracts/paths';

/** Shared steps for probes that drive the Phase 1 workspace UI through its test ids. */
const TIMEOUT_MS = 30_000;

/**
 * Waits for the tree and the active pane to be ready, checking every frame in
 * the page, and returns the epoch time of the frame painted after it.
 * Playwright's `waitForSelector` backs off to polls 500 ms apart, which a
 * start-up timing would count.
 */
export async function waitForWorkspace(page: Page): Promise<number> {
  await page.waitForLoadState('domcontentloaded');
  for (;;) {
    try {
      return (await page.evaluate(`new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('workspace not ready after ${TIMEOUT_MS} ms')), ${TIMEOUT_MS});
        const ready = () => document.querySelector('[data-testid="tree-ready"][data-ready="true"]') && document.querySelector('[data-testid="pane-ready"][data-ready="true"]');
        const check = () => {
          if (!ready()) return requestAnimationFrame(check);
          clearTimeout(timer);
          // Two frames: the one that commits the last change, and the paint after it.
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now())));
        };
        check();
      })`)) as number;
    } catch (e) {
      // The first document can be replaced while the app loads; ask the new one.
      if (!/context was destroyed|navigation/i.test(String(e))) throw e;
    }
  }
}

/** Notes under `maxBytes`, shallowest first, from the scanner's entry list. */
/** Notes with a size in [minBytes, maxBytes), shallowest first. */
export async function pickNotesSized(page: Page, minBytes: number, maxBytes: number, count: number): Promise<FileStat[]> {
  const entries = (await page.evaluate('window.notesApi.invoke("scanner:getEntries")')) as FileStat[];
  return entries
    .filter((e) => e.kind === 'file' && e.path.endsWith('.md') && e.size >= minBytes && e.size < maxBytes)
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
    .slice(0, count);
}

export async function pickNotes(page: Page, maxBytes: number, count: number): Promise<string[]> {
  const entries = (await page.evaluate('window.notesApi.invoke("scanner:getEntries")')) as FileStat[];
  return entries
    .filter((e) => e.kind === 'file' && e.path.endsWith('.md') && e.size < maxBytes)
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
    .slice(0, count)
    .map((e) => e.path);
}

const rowSelector = (path: string) => `.file-tree__row[data-path=${JSON.stringify(path)}]`;

/** How long a row gets to appear after its folder is expanded, before the list is scrolled to find it. */
const ROW_MS = 2_000;

/**
 * Expands each collapsed ancestor folder in the tree (an expanded one is left
 * alone: clicking it would collapse it), scrolling the virtual list to each
 * row it needs.
 */
export async function revealInTree(page: Page, path: string): Promise<void> {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join('/');
    const child = parts.slice(0, i + 1).join('/');
    if (await page.$(rowSelector(child))) continue;
    await scrollTo(page, folder);
    if (await page.$(`${rowSelector(folder)} .file-tree__twisty.is-closed`)) {
      await page.click(rowSelector(folder));
      if (await page.waitForSelector(rowSelector(child), { timeout: ROW_MS }).catch(() => null)) continue;
    }
    await scrollTo(page, child);
  }
  await scrollTo(page, path);
}

/** Scrolls the virtual list from the top until a row is mounted, a page and a frame at a time. */
async function scrollTo(page: Page, path: string): Promise<void> {
  if (await page.$(rowSelector(path))) return;
  const scroll = (expr: string) => page.evaluate(`(() => { const s = document.querySelector('.file-tree__scroll'); ${expr}; return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(s.scrollTop + s.clientHeight >= s.scrollHeight)))); })()`) as Promise<boolean>;
  let atEnd = await scroll('s.scrollTop = 0');
  while (!(await page.$(rowSelector(path))) && !atEnd) atEnd = await scroll('s.scrollTop += s.clientHeight');
  await page.waitForSelector(rowSelector(path), { timeout: TIMEOUT_MS });
}

/** Clicks a revealed file row and returns ms until its editor has painted. Runs in the page (scripts have no DOM types). */
export async function timeOpen(page: Page, path: string): Promise<number> {
  const target = JSON.stringify(path);
  return (await page.evaluate(`(async () => {
    const row = document.querySelector('.file-tree__row[data-path=' + JSON.stringify(${target}) + ']');
    if (!row) throw new Error('row not mounted: ' + ${target});
    const start = performance.now();
    row.click();
    await new Promise((resolve) => {
      const check = () => {
        const pane = document.querySelector('[data-testid="pane-ready"]');
        // The note's editor: the Markdown view (Phase 8), the rich view, or Code/Raw.
        if (pane && pane.getAttribute('data-path') === ${target} && pane.getAttribute('data-ready') === 'true' && pane.querySelector('.md-view .cm-content, .code-view .view-lines, .rich-doc.ProseMirror')) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
    // Two frames: the one that commits the editor, and the paint after it.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - start;
  })()`)) as number;
}
