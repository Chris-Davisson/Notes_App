/** Exercise the extracted Windows package or a local production build. */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { testFileTree } from './file-tree.mjs';
import { checkInspection } from './inspect-check.mjs';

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
  await cp(new URL('../../fixtures/svg-cycle/', import.meta.url), join(workspace, 'Art'), { recursive: true });
  await mkdir(join(workspace, 'Browse', 'Archive'), { recursive: true });
  await writeFile(join(workspace, 'Browse', 'A.md'), '');
  await writeFile(join(workspace, 'Browse', 'B.md'), 'Keep this\r\n');
  for (const name of ['Switch.md', 'Default.md']) await writeFile(join(workspace, name), sample);
  const html = '<body>\r\n  <p>Windows</p>\r\n</body>\r\n';
  for (const name of ['Preview.html', 'Source.htm']) await writeFile(join(workspace, name), html);
  const note = '---\r\nstatus: draft\r\ntags: [one, two]\r\n---\r\nBody';
  await writeFile(join(workspace, 'Properties.md'), note);
  // A packaged app (Windows CI) bypasses isolated.cjs: start it as an existing Power install too.
  if (executablePath) await writeFile(join(profile, 'settings.json'), JSON.stringify({ interfacePreset: 'power' }));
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
  const saved = async (name, expected) => {
    const disk = () => readFile(join(workspace, name), 'utf8');
    const deadline = Date.now() + 10000;
    while (await disk() !== expected && Date.now() < deadline) await delay(50);
    assert.equal(await disk(), expected);
  };
  await by('start-pane').waitFor();
  await checkInspection(page, workspace);
  console.log('OK  Inspect worker reads SQLite and archives and stops a gzip bomb');
  const originalSize = await page.evaluate(() => [innerWidth, innerHeight]);
  const switchView = async name => {
    const more = page.getByRole('button', { name: 'More pane actions' });
    if (await more.isVisible()) await more.click();
    await by('view-' + name).click();
  };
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
  await resize(...originalSize);
  await testFileTree({ app, page, workspace, saved });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open('Art');
  await open('Art/Sequence.md');
  const animation = page.getByRole('group', { name: 'SVG animation' });
  const frameLoaded = (path) => page.waitForFunction(name => {
    const img = document.querySelector('.svg-sequence img, .media-view--image img');
    return img?.currentSrc.includes(name) && img.complete && img.naturalWidth > 0;
  }, path);
  await frameLoaded('page-02.svg');
  // Re-clicking an open Article row keeps Article view instead of resetting to Markdown.
  await open('Art/Sequence.md');
  await by('article-view').waitFor();
  assert.equal(await animation.getByLabel('Previous frame').count(), 0);
  assert.equal(await animation.getByLabel('Next frame').count(), 0);
  const toggleBtn = animation.getByRole('button', { name: 'Pause animation' });
  const btnStyle = await toggleBtn.evaluate((btn) => {
    const cs = getComputedStyle(btn);
    const wrapRect = btn.closest('.svg-sequence').getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    return {
      borderWidth: cs.borderTopWidth,
      text: btn.textContent.trim(),
      nearRight: Math.abs(wrapRect.right - btnRect.right) <= 24,
      nearBottom: Math.abs(wrapRect.bottom - btnRect.bottom) <= 24,
    };
  });
  assert.equal(btnStyle.borderWidth, '0px', 'pause/play button should have no border');
  assert.equal(btnStyle.text, '', 'pause/play button should be icon-only');
  assert.equal(btnStyle.nearRight && btnStyle.nearBottom, true, 'pause/play icon should sit in the bottom right');

  await toggleBtn.click();
  await animation.getByRole('button', { name: 'Play animation' }).waitFor();
  const currentFrame = () => animation.locator('img').evaluate((img) => img.currentSrc);
  const pausedSrc = await currentFrame();
  await delay(800);
  assert.equal(await currentFrame(), pausedSrc);

  // Markdown live preview also plays ?cycle SVG sequences with the borderless bottom-right pause/play icon.
  await switchView('markdown');
  await by('pane-ready').locator('.cm-content').waitFor();
  await frameLoaded('page-02.svg');
  assert.equal(await animation.getByLabel('Previous frame').count(), 0);
  assert.equal(await animation.getByLabel('Next frame').count(), 0);
  await animation.getByRole('button', { name: 'Pause animation' }).click();
  await animation.getByRole('button', { name: 'Play animation' }).waitFor();
  const mdPausedSrc = await currentFrame();
  await delay(800);
  assert.equal(await currentFrame(), mdPausedSrc);
  await switchView('article');
  await by('article-view').waitFor();

  await open('Art/page-01.svg');
  assert.equal(await animation.getByLabel('Previous frame').count(), 0);
  assert.equal(await animation.getByLabel('Next frame').count(), 0);
  await animation.getByLabel('Frame duration').selectOption('250');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await frameLoaded('page-03.svg');
  await page.keyboard.press('Space');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open('Art/Sequence.md');
  await animation.getByRole('button', { name: 'Play animation' }).waitFor();
  await frameLoaded('page-01.svg');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open('Art');
  console.log('OK  SVG playback in Article, Markdown live preview, and SVG Preview with bottom-right icon toggle and reduced motion');
  await by('open-settings').click();
  await by('settings-tab-general').click();
  // Simulate a different build and intercept the browser handoff without downloading anything.
  await app.evaluate(({ BrowserWindow }) => {
    const original = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      if (String(args[0]).endsWith('/git/ref/tags/v0.0.1')) {
        globalThis.fetch = original;
        return Response.json({ object: { type: 'commit', sha: 'a'.repeat(40) } });
      }
      return original(...args);
    };
    BrowserWindow.getAllWindows()[0].webContents.setWindowOpenHandler(({ url }) => {
      globalThis.requestedDownload = url;
      return { action: 'deny' };
    });
  });
  const download = page.getByRole('button', { name: /Download (Mac ZIP|Windows installer)/ });
  assert.equal(await download.count(), 0);
  await page.getByRole('button', { name: 'Check for updates' }).click();
  if (process.platform === 'darwin' && process.arch === 'arm64' || process.platform === 'win32' && process.arch === 'x64') {
    await download.click();
    const filename = process.platform === 'darwin' ? 'macOS-Apple-Silicon.zip' : 'Windows-x64-Setup.exe';
    assert.equal(await app.evaluate(() => globalThis.requestedDownload),
      'https://github.com/Chris-Davisson/Notes_App/releases/download/v0.0.1/Notes-App-0.0.1-' + filename);
    if (process.platform === 'win32') {
      await page.getByRole('button', { name: 'Download portable ZIP' }).click();
      assert.equal(await app.evaluate(() => globalThis.requestedDownload),
        'https://github.com/Chris-Davisson/Notes_App/releases/download/v0.0.1/Notes-App-0.0.1-Windows-x64.zip');
    }
    console.log('OK  Update check offers the matching direct browser download');
  }
  await open('Properties.md');
  const remove = page.locator('.md-props__remove[aria-label="Remove status"]');
  await page.locator('.md-props__row').filter({ has: remove }).hover();
  await remove.click();
  await remove.waitFor({ state: 'detached' });
  await open('Switch.md');
  await by('pane-ready').filter({ hasText: 'Windows' }).waitFor();
  await saved('Properties.md', note.replace('status: draft\r\n', ''));
  await open('Properties.md');
  await page.locator('[aria-label="Remove tags"]').waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  assert.ok(await by('pane-undo').isEnabled(), 'Undo should survive a tree switch');
  await page.keyboard.press(modifier + '+z');
  await remove.waitFor({ state: 'attached' });
  await saved('Properties.md', note);
  await open('Switch.md');
  await by('pane-ready').filter({ hasText: 'Windows' }).waitFor();
  await open('Properties.md');
  await remove.waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  await by('pane-redo').click();
  await remove.waitFor({ state: 'detached' });
  await saved('Properties.md', note.replace('status: draft\r\n', ''));
  await open('Switch.md');
  await by('pane-ready').filter({ hasText: 'Windows' }).waitFor();
  await page.keyboard.press('Tab');
  assert.ok(await by('pane-undo').isDisabled(), 'History belongs to the file that was edited');
  await writeFile(join(workspace, 'Properties.md'), 'Changed outside the editor');
  await open('Properties.md');
  await by('pane-ready').filter({ hasText: 'Changed outside the editor' }).waitFor();
  await page.keyboard.press('Tab');
  assert.ok(await by('pane-undo').isDisabled(), 'Stale history must not undo external changes');
  await open('Switch.md');
  await by('pane-ready').filter({ hasText: 'Windows' }).waitFor();
  console.log('OK  Property deletion, keyboard undo and toolbar redo survive file switches');
  console.log('OK  Half-screen and narrow windows retain editor space and sidebar access');
  await switchView('code');
  const lines = by('code-view').locator('.view-line');
  await lines.nth(2).waitFor();
  assert.equal(await lines.nth(2).textContent(), '**Windows**');
  await lines.nth(2).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press(modifier + '+s');
  await saved('Switch.md', sample.replace('**\r', '**!\r'));
  await switchView('markdown');
  await by('pane-ready').locator('.cm-content').waitFor();
  await page.evaluate(() => window.notesApi.invoke('settings:set', { defaultViews: { md: 'code' } }));
  await open('Default.md');
  await lines.nth(2).waitFor();
  assert.equal(await lines.nth(2).textContent(), '**Windows**');
  await open('Preview.html');
  await by('web-frame').waitFor();
  await switchView('code');
  await lines.nth(1).waitFor();
  assert.match(await lines.nth(1).textContent(), /<p>Windows<\/p>/);
  await lines.nth(1).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press(modifier + '+s');
  await saved('Preview.html', html.replace('</p>', '</p>!'));
  await switchView('web');
  await by('web-frame').waitFor();
  await page.evaluate(() => window.notesApi.invoke('settings:set', { defaultViews: { md: 'code', htm: 'code' } }));
  await open('Source.htm');
  await lines.nth(1).waitFor();
  assert.match(await lines.nth(1).textContent(), /<p>Windows<\/p>/);
  console.log('OK  HTML opens from Web and by default, edits and saves CRLF');
  await open('Default.md');
  await lines.nth(2).waitFor();
  // Simulate an editor that mounted without displaying any lines.
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await by('manual-save-badge').waitFor();
  await lines.nth(2).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  await switchView('markdown');
  await by('pane-ready').locator('.cm-content').waitFor();
  await page.addStyleTag({ content: '.monaco-editor .view-line { display: none !important; }' });
  await switchView('code');
  const raw = by('code-fallback').locator('.cm-line').nth(2);
  await raw.waitFor();
  assert.equal(await raw.textContent(), '**Windows** draft');
  assert.equal(await readFile(join(workspace, 'Default.md'), 'utf8'), sample);
  await open('Preview.html');
  await by('web-frame').waitFor();
  await switchView('code');
  const htmlSource = by('code-fallback').locator('.cm-line').nth(1);
  await htmlSource.waitFor();
  assert.match(await htmlSource.textContent(), /<p>Windows<\/p>!/);
  await htmlSource.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  await switchView('web');
  await by('web-frame').contentFrame().locator('body').filter({ hasText: '! draft' }).waitFor();
  await switchView('code');
  await htmlSource.waitFor();
  assert.match(await htmlSource.textContent(), /<p>Windows<\/p>! draft/);
  assert.equal(await readFile(join(workspace, 'Preview.html'), 'utf8'), html.replace('</p>', '</p>!'));
  console.log('OK  Blank HTML editor recovers and preserves unsaved source across Web and Code');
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
