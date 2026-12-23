/** Real panes, native font scaling and a dense workspace in a throwaway Electron profile. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-layout-'));
const profile = join(root, 'profile');
const workspace = join(root, 'Fieldwork');
const source = 'Field notes.md';
const note = [
  '# Field notes', '',
  'The first prototype is ready for a walk along the coast. We’ll test it with two small groups on Friday, just before the tide turns.', '',
  '## What we’re looking for', '',
  'Can someone find the trailhead without a map? Start with the [route sketch](./Route.canvas) and compare it with the [interview guide](./Interview%20guide.md).', '',
  '> Record what people do first. Save the questions for the walk back.', '',
  '## Before Friday', '',
  '- [x] Confirm the meeting point with Ana', '- [ ] Print the **field guide** for both groups', '- [ ] Charge the recorders and label the spares', '',
  'Meet at the north gate at **8:30 am**. Bring a pencil and a dry bag.',
].join('\n');
const snapDir = process.env.NOTES_TEST_SCREENSHOTS;
const board = '---\nkanban-plugin: board\n---\n\n## Planning\n\n- [ ] Prepare sample kits\n\n## In progress\n\n- [ ] Test the trail\n\n## Done\n\n**Complete**\n';
const pageDoc = JSON.stringify({ nodes: [{ id: 'm', type: 'text', x: 48, y: 36, width: 460, height: 160, text: '## Morning walk\n\nStart at the north gate, overlooking the bay.\n\n- [ ] Record the tide\n- [ ] Photograph the path' }], edges: [] });
let app;
try {
  await Promise.all([profile, workspace].map((dir) => mkdir(dir)));
  const files = {
    [source]: note, 'Interview guide.md': '# Interview guide', 'Route.canvas': pageDoc, 'Research.page': pageDoc,
    'Trip plan.kanban': board, 'Reading list.md': '[Field notes](./Field%20notes.md)', 'Expenses.csv': 'Item,Price',
    'Project brief.md': '[Field notes](./Field%20notes.md)', '2026.12.11.md': '# Today',
  };
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(join(workspace, file), text)));
  await Promise.all(['Archive', 'Resources', 'Interviews'].map((name) => mkdir(join(workspace, name))));
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const by = (name) => page.getByTestId(name);
  const open = async (path) => page.locator('.file-tree__row[data-path="' + path + '"]').click();
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  const settings = async (theme, scale, sidebarWidth) => {
    await page.evaluate((patch) => window.notesApi.invoke('settings:set', patch), { theme, sidebarWidth, typography: { scale, uiFont: null, monoFont: null } });
    await page.locator('html[data-theme="' + theme + '"]').waitFor();
    await frame();
  };
  const snapshot = async (name) => {
    if (!snapDir) return;
    await frame();
    await page.screenshot({ path: join(snapDir, name + '.png') });
  };
  const checkLayout = async () => {
    await frame();
    const issues = await page.evaluate(() => {
      const problems = [];
      const align = (left, right, edge) => {
        const target = document.querySelector(left).getBoundingClientRect()[edge];
        for (const el of document.querySelectorAll(right)) {
          const actual = el.getBoundingClientRect()[edge];
          if (Math.abs(actual - target) > 1) problems.push({ left, right, edge, target, actual });
        }
      };
      align('.workspace-heading', '.pane__tabs', 'bottom');
      const twoRows = document.querySelector('.workspace-modes');
      align('.workspace-actions', twoRows ? '.format-bar' : '.app-shell__main .app-shell__header', 'bottom');
      align('.external-changes__trigger', '.writing-status', 'top');
      align('.external-changes__count', '.workspace-count', 'right');
      for (const el of document.querySelectorAll([
        '.workspace-actions', '.workspace-row', '.file-tree__scroll', '.links-panel__body', '.recent-ops__list',
        '.app-shell__header', '.format-bar', '.writing-status', '.binder__columns', '.binder__col-header',
      ].join(','))) {
        if (el.scrollWidth > el.clientWidth + 1) problems.push({ class: el.className, overflow: el.scrollWidth - el.clientWidth });
      }
      for (const el of document.querySelectorAll('.file-tree__scroll, .recent-ops__list, .links-panel__body, .binder__page-scroll')) {
        if (el.clientHeight < 32) problems.push({ class: el.className, height: el.clientHeight });
      }
      return problems;
    });
    assert.deepEqual(issues, []);
  };
  const checkMenu = async (trigger, selector, item) => {
    await page.getByRole('button', { name: trigger }).last().press('Enter');
    const menu = page.locator(selector + ':popover-open');
    await menu.getByRole('button', { name: item }).waitFor();
    assert.ok(await menu.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
    }), trigger + ' should fit on screen');
    await page.keyboard.press('Tab');
    assert.ok(await menu.evaluate((el) => el.contains(document.activeElement)), trigger + ' should accept keyboard focus');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  };
  await by('start-pane').waitFor();
  await snapshot('home');
  await open(source);
  await by('md-content').waitFor();
  await by('links-panel').getByText('Interview guide.md', { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  const preferences = async (patch) => {
    await page.evaluate((values) => window.notesApi.invoke('settings:set', values), patch);
    await frame();
  };
  const headerHeight = () => page.locator('.pane__tabs').evaluate((el) => el.clientHeight);
  const headingSize = () => page.locator('.md-h1').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  const compact = await headerHeight();
  const originalHeading = await headingSize();
  await preferences({ headerSize: 'large', headingScale: 0.75, showMarkdownToolbar: false });
  assert.ok(await headerHeight() > compact);
  assert.equal(await headingSize(), originalHeading * 0.75);
  assert.ok(await by('format-bar').isHidden());
  await preferences({ headerSize: 'compact', headingScale: 1, showMarkdownToolbar: true });
  await by('format-bar').waitFor();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await snapshot('writing');
  await checkLayout();
  await preferences({ viewModes: 'both' });
  await by('shell-mode-toggle').waitFor();
  await checkLayout();
  await preferences({ viewModes: 'workspace' });
  await by('shell-mode-toggle').waitFor({ state: 'hidden' });
  assert.match(await by('writing-status').innerText(), /101 words/);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  assert.match(await by('writing-status').innerText(), /101 words selected/);
  await page.keyboard.press('ArrowRight');
  for (const theme of ['obsidian', 'nord', 'solarized', 'cyberpunk', 'light']) {
    await settings(theme, 1, null);
    await checkLayout();
  }
  await snapshot('light');
  await settings('dark', 1, null);
  const zen = page.getByRole('button', { name: 'Zen mode' });
  await zen.click();
  await page.locator('.app-shell.is-zen').waitFor();
  assert.ok(await by('writing-status').isHidden());
  assert.ok(await by('format-bar').isHidden());
  await snapshot('zen');
  await page.getByRole('button', { name: 'Formatting toolbar' }).click();
  await by('format-bar').waitFor();
  await zen.click();
  await checkLayout();
  await page.getByRole('button', { name: 'More pane actions' }).click();
  await page.getByRole('button', { name: 'Split right' }).click();
  await by('md-content').nth(1).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(976, 696));
  await settings('dark', 1.5, 180);
  await snapshot('split');
  await checkLayout();
  await checkMenu('More pane actions', '.pane-tools', 'Split down');
  await checkMenu('More formatting', '.format-extra', 'Checklist');
  await settings('light', 1.5, 640);
  await snapshot('minimum');
  await checkLayout();
  await checkMenu('More formatting', '.format-extra', 'Checklist');
  await checkMenu('More pane actions', '.pane-tools', 'Make task');
  await page.getByRole('button', { name: 'More formatting' }).last().press('Enter');
  await page.locator('.format-extra:popover-open').getByTestId('format-link').click();
  await by('format-link-input').fill('./Interview%20guide.md');
  await by('format-link-input').press('Escape');
  await page.locator('.format-extra:popover-open').waitFor({ state: 'hidden' });
  await settings('obsidian', 0.75, null);
  await checkLayout();
  await settings('dark', 1.5, 180);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w');
  await by('md-content').nth(1).waitFor({ state: 'detached' });
  await by('make-task').click();
  await by('task-title').fill('Confirm the meeting point with Ana');
  await by('task-board').selectOption('Trip plan.kanban');
  await by('task-submit').click();
  await by('task-created').waitFor();
  await page.getByRole('button', { name: 'Dismiss task confirmation' }).click();
  await by('recent-operations').getByRole('button', { name: /Recent Operations/ }).click();
  await snapshot('sidebar');
  await checkLayout();
  const undo = by('recent-operations').getByRole('button', { name: 'Undo' });
  assert.ok(await undo.evaluate((el) => {
    const list = el.closest('ul').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= list.top && r.bottom <= list.bottom;
  }), 'Undo must be visible even with Links expanded');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(976, 504));
  await checkLayout();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(976, 696));
  await settings('dark', 1, null);
  await snapshot('operations');
  await checkLayout();
  for (let width = 1600; width >= 900; width -= 50) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 696), width);
    await page.waitForFunction((w) => Math.abs(innerWidth - w) < 2, width);
    await checkLayout();
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(976, 696));
  await by('recent-operations').getByRole('button', { name: /Recent Operations/ }).click();
  // Link navigation opens a second tab. A single tree click replaces the current one.
  await by('links-panel').getByText('Route.canvas', { exact: true }).click();
  await by('whiteboard').waitFor();
  await preferences({ canvasBorder: 5 });
  assert.equal(await page.locator('.wb-card').first().evaluate((el) => getComputedStyle(el).borderLeftWidth), '5px');
  await preferences({ canvasBorder: 0 });
  assert.equal(await page.locator('.wb-card').first().evaluate((el) => getComputedStyle(el).borderLeftWidth), '0px');
  await checkMenu('More board tools', '.wb-toolbar__extra', 'Bundle');
  const tabs = page.getByRole('tab');
  assert.equal(await tabs.count(), 2);
  await tabs.last().press('Home');
  await by('writing-status').waitFor();
  await tabs.first().press('ArrowRight');
  await by('whiteboard').waitFor();
  await by('pane-new-tab').click();
  await by('start-pane').waitFor();
  assert.equal(await tabs.count(), 3);
  // A truncated title must not leave empty space before the new-tab button.
  await tabs.first().locator('.pane__tab-title').evaluate((title) => {
    const original = title.textContent;
    try {
      title.textContent = 'Designing Data Systems '.repeat(5);
      const list = title.closest('[role="tablist"]');
      const last = list.lastElementChild;
      if (list.getBoundingClientRect().right - last.getBoundingClientRect().right > 1) {
        throw new Error('New-tab button drifted away from the final tab');
      }
    } finally {
      title.textContent = original;
    }
  });
  // A split blank tab shows a start pane on both sides; keyboard focus in one selects its pane.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ControlOrMeta+Backslash');
  const panes = page.locator('section.pane');
  await panes.nth(1).getByTestId('start-pane').waitFor();
  assert.match(await panes.nth(1).getAttribute('class'), /is-active/);
  await panes.nth(0).getByTestId('start-new-file').focus();
  await page.waitForFunction(() => document.querySelector('section.pane')?.classList.contains('is-active'));
  await panes.nth(1).locator('.pane__tab-close').click();
  await panes.nth(1).waitFor({ state: 'detached' });
  assert.equal(await tabs.count(), 3);
  await settings('light', 1, null);
  await open('Research.page');
  await by('notebook-page-title').waitFor();
  assert.equal(await tabs.count(), 3);
  // The mode switch shows only with both modes offered (Settings → Display).
  await page.evaluate(() => window.notesApi.invoke('settings:set', { viewModes: 'both' }));
  await by('shell-mode-toggle').click();
  await by('binder-sidebar').waitFor();
  await snapshot('notebook');
  await checkLayout();
  await settings('dark', 1.5, 180);
  await snapshot('binder');
  await checkLayout();
  const sections = await page.locator('.binder__sections').boundingBox();
  const pages = await page.locator('.binder__pages').boundingBox();
  assert.ok(pages.y >= sections.y + sections.height - 1, 'Sections stack above pages when space is tight');
  assert.equal(await readFile(join(workspace, source), 'utf8'), note);
  assert.deepEqual(errors, []);
  console.log('OK  Workspace and Notebook layouts with temporary notes');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
