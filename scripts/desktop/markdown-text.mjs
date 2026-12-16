/** Exercise the extracted Windows package or a local production build. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-text-'));
const workspace = join(root, 'Workspace');
const profile = join(root, 'Profile');
const executablePath = process.argv[2];
const sample = '# Title\r\n\r\n**Windows**\r\n';
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
let app;
try {
  await mkdir(profile);
  await mkdir(workspace);
  for (const name of ['Switch.md', 'Default.md']) await writeFile(join(workspace, name), sample);
  app = await electron.launch({
    executablePath,
    args: [executablePath ? '--user-data-dir=' + profile : 'scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const by = name => page.getByTestId(name);
  const open = name => page.locator('.file-tree__row[data-path="' + name + '"]').click();
  await by('start-pane').waitFor();
  const resize = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(...size);
    }, [width, height]);
    await page.waitForFunction(([w, h]) => Math.abs(innerWidth - w) <= 1 && Math.abs(innerHeight - h) <= 1, [width, height]);
  };
  await resize(640, 540);
  await open('Switch.md');
  await by('pane-ready').locator('.cm-content').waitFor();
  await resize(360, 400);
  const show = page.getByRole('button', { name: 'Show sidebar' });
  await show.waitFor();
  assert.ok(await by('pane-ready').evaluate(el => el.clientWidth >= 280 && el.getBoundingClientRect().right <= innerWidth + 1));
  await show.click();
  await open('Default.md');
  await show.waitFor();
  await resize(1080, 650);
  await open('Switch.md');
  console.log('OK  Half-screen and narrow windows retain editor space and sidebar access');
  await by('view-code').click();
  const lines = by('code-view').locator('.view-line');
  await lines.nth(2).waitFor();
  assert.equal(await lines.nth(2).textContent(), '**Windows**');
  await lines.nth(2).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press(modifier + '+s');
  await page.waitForFunction(async expected => {
    const result = await window.notesApi.invoke('fs:readText', 'Switch.md');
    return result.ok && result.content.text === expected;
  }, sample.replace('**\r', '**!\r'));
  assert.equal(await readFile(join(workspace, 'Switch.md'), 'utf8'), sample.replace('**\r', '**!\r'));
  await by('view-markdown').click();
  await by('pane-ready').locator('.cm-content').waitFor();
  await page.evaluate(() => window.notesApi.invoke('settings:set', { defaultViews: { md: 'code' } }));
  await open('Default.md');
  await lines.nth(2).waitFor();
  assert.equal(await lines.nth(2).textContent(), '**Windows**');
  // Simulate an editor that mounted without displaying any lines.
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await by('manual-save-badge').waitFor();
  await lines.nth(2).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  await by('view-markdown').click();
  await by('pane-ready').locator('.cm-content').waitFor();
  await page.addStyleTag({ content: '.monaco-editor .view-line { display: none !important; }' });
  await by('view-code').click();
  const raw = by('code-fallback').locator('.cm-line').nth(2);
  await raw.waitFor();
  assert.equal(await raw.textContent(), '**Windows** draft');
  assert.equal(await readFile(join(workspace, 'Default.md'), 'utf8'), sample);
  assert.deepEqual(errors, []);
  console.log('OK  Blank Text editor recovers the unsaved Markdown draft');
  console.log('OK  Markdown Text opens by switch and by default, edits and saves CRLF');
} finally {
  if (app && app.process().exitCode === null && !app.process().signalCode) {
    const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(15000) });
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await exited;
  }
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
