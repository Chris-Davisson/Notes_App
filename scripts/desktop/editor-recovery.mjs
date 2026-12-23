import { chooseView } from './pane-actions.mjs';
/** A failed lazy editor must not remove the renderer's save/quit listener. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-view-recovery-'));
const profile = join(root, 'profile');
const workspace = join(root, 'Workspace');
const path = 'Field notes.page';
const original = JSON.stringify({
  nodes: [{ id: 'paragraph', type: 'text', x: 40, y: 40, width: 320, height: 120, text: 'Original' }], edges: [],
});
const draft = 'Typed just before switching to Code';
const disk = () => readFile(join(workspace, path), 'utf8');
let app;
try {
  await Promise.all([mkdir(profile), mkdir(workspace)]);
  await writeFile(join(workspace, path), original);
  await writeFile(join(workspace, 'fallback.html'), '<body>\r\n  <p>Hello</p>\r\n</body>');
  await writeFile(join(workspace, 'fallback.md'), '# Draft\r\n\r\n**Raw**\r\n');
  await writeFile(join(workspace, 'fallback.js'), 'function hello(){return 42;}');
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  const by = (name) => page.getByTestId(name);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  // Reject only the first Code view's local JS module, never the note read or save.
  await app.evaluate(({ session }) => {
    session.defaultSession.webRequest.onBeforeRequest((request, done) => {
      done({ cancel: /\/CodeView-[^/]+\.js$/.test(request.url) });
    });
  });
  await page.locator('.file-tree__row[data-path="fallback.js"]').click();
  const source = by('code-fallback').locator('.cm-content');
  await source.locator('.cm-line').nth(2).waitFor();
  assert.match(await source.innerText(), /return 42/);
  await source.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.keyboard.type('const answer = 42;');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await page.waitForFunction(async () => {
    const result = await window.notesApi.invoke('fs:readText', 'fallback.js');
    return result.ok && result.content.text === 'const answer = 42;';
  });
  console.log('OK  Failed Monaco import still opens editable JavaScript with formatting');
  await page.locator('.file-tree__row[data-path="fallback.html"]').click();
  await by('web-frame').waitFor();
  await chooseView(page, 'code');
  await source.locator('.cm-line').nth(1).waitFor();
  assert.match(await source.innerText(), /<p>Hello<\/p>/);
  console.log('OK  Failed Monaco import still opens HTML source from Web');
  await page.locator('.file-tree__row[data-path="fallback.md"]').click();
  await chooseView(page, 'code');
  const raw = source.locator('.cm-line').nth(2);
  await raw.waitFor();
  assert.equal(await raw.textContent(), '**Raw**');
  await raw.click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await page.waitForFunction(async () => {
    const result = await window.notesApi.invoke('fs:readText', 'fallback.md');
    return result.ok && result.content.text === '# Draft\r\n\r\n**Raw**!\r\n';
  });
  console.log('OK  Failed Monaco import keeps Markdown Text editable with CRLF');

  await page.locator('.file-tree__row[data-path="' + path + '"]').click();
  await by('notebook-page-title').waitFor();
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await by('manual-save-badge').waitFor();
  await by('page-column-text').click({ position: { x: 8, y: 10 } });
  await by('page-column-editor').fill(draft);
  await chooseView(page, 'code');
  const fallback = by('view-failure');
  await fallback.waitFor();
  assert.match(await fallback.innerText(), /Code view/);
  await fallback.getByRole('button', { name: 'Open Page' }).click();
  await by('page-column-text').getByText(draft, { exact: true }).waitFor();
  assert.equal(await disk(), original);
  console.log('OK  Failed Code load leaves Page navigation and the unsaved column intact');

  // A rejected dynamic import is cached until reload. The real reload path must
  // save a recovery copy and let the restored tab load Code on the next attempt.
  await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(null));
  await chooseView(page, 'code');
  await fallback.getByRole('button', { name: 'Reload app' }).click();
  await by('draft-recovery').waitFor();
  await by('code-view').locator('.monaco-editor').waitFor();
  const recovered = await page.evaluate(async (file) => {
    const entries = await window.notesApi.invoke('history:list', file);
    return window.notesApi.invoke('history:readBlob', entries.find((entry) => entry.source === 'local-unsaved').hash);
  }, path);
  assert.equal(JSON.parse(recovered).nodes[0].text, draft);
  assert.equal(await disk(), original);
  await by('view-page').click();
  await by('notebook-page-title').waitFor();
  await chooseView(page, 'code');
  await by('code-view').locator('.monaco-editor').waitFor();
  await by('view-page').click();
  await by('notebook-page-title').waitFor();
  assert.deepEqual(errors, []);
  console.log('OK  Protected reload keeps the Page draft in History and restores Page ↔ Code');

  // Deliver the reload request after the timeout. The normal renderer
  // acknowledgement should dismiss the sheet and finish the reload.
  await app.evaluate(({ app, BrowserWindow, dialog }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    let delayed;
    contents.send = (channel, ...args) => {
      if (channel === 'app:flushBeforeClose') delayed = () => send(channel, ...args);
      else send(channel, ...args);
    };
    dialog.showMessageBox = (_, options) => new Promise((resolve) => {
      app.reloadOptions = options.buttons;
      options.signal.addEventListener('abort', () => {
        app.dismissed = true;
        resolve({ response: 0 });
      }, { once: true });
      contents.send = send;
      delayed();
    });
  });
  const reloaded = page.waitForEvent('load');
  await page.evaluate(() => { void window.notesApi.invoke('app:reloadRenderer'); });
  await reloaded;
  await by('notebook-page-title').waitFor();
  assert.deepEqual(await app.evaluate(({ app }) => [app.reloadOptions, app.dismissed]), [['Cancel'], true]);
  console.log('OK  A delayed save reply closes the wait message and reload has no bypass');

  // Drop only the quit request in this throwaway window. No production hooks.
  // A native sheet is simulated so a failed test never strands the runner.
  await app.evaluate(({ app, BrowserWindow, dialog }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    app.sheets = [];
    app.answers = [1, 0, 1, 1];
    contents.send = (channel, ...args) => {
      if (channel === 'app:flushBeforeClose') return;
      return send(channel, ...args);
    };
    dialog.showMessageBox = async (_, options) => {
      app.sheets.push([options.buttons, options.defaultId, options.cancelId]);
      return { response: app.answers.shift() ?? 0 };
    };
    app.quit();
  });
  const timeout = JSON.parse(await readFile('config/behavior.json', 'utf8')).closeFlushTimeoutMs;
  const deadline = Date.now() + timeout + 5000;
  while (await app.evaluate(({ app }) => app.sheets.length < 2) && Date.now() < deadline) {
    await page.waitForTimeout(50);
  }
  assert.deepEqual(await app.evaluate(({ app }) => app.sheets), [
    [['Cancel', 'Quit Anyway…'], 0, 0],
    [['Cancel', 'Quit Anyway'], 0, 0],
  ]);
  await by('notebook-page-title').waitFor();
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(timeout + 8000) });
  await app.evaluate(({ app }) => app.quit());
  const [code] = await exited;
  assert.equal(code, 0);
  app = undefined;
  console.log('OK  An unanswered quit request allows cancel or explicitly confirmed exit');
} finally {
  if (app) await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
  await rm(root, { recursive: true, force: true });
}
