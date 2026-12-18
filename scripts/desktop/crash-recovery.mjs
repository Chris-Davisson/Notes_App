/** A crashed window reloads once with an honest notice; crashing again at once asks Reload or Quit. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-crash-'));
const profile = join(root, 'profile');
const workspace = join(root, 'Workspace');
let app;
try {
  await Promise.all([mkdir(profile), mkdir(workspace)]);
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.getByTestId('start-pane').waitFor();
  // Native sheets are simulated so a failed test never strands the runner. No production hooks.
  await app.evaluate(({ app, dialog }) => {
    app.sheets = [];
    app.answers = [];
    dialog.showMessageBox = async (_, options) => {
      app.sheets.push({ message: options.message, detail: options.detail, buttons: options.buttons ?? [] });
      return { response: app.answers.shift() ?? 0 };
    };
  });
  // Page objects do not survive a renderer crash: drive and check through main.
  const crash = (answers) => app.evaluate(({ app, BrowserWindow }, answers) => {
    app.answers = answers;
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
  }, answers);
  const sheets = async (count) => {
    const deadline = Date.now() + 15000;
    let seen = [];
    while (Date.now() < deadline) {
      seen = await app.evaluate(({ app }) => app.sheets);
      if (seen.length >= count) return seen;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`expected ${count} sheets, saw ${JSON.stringify(seen)}`);
  };
  const pageWorks = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents
    .executeJavaScript('new Promise((resolve) => { const check = () => document.querySelector(\'[data-testid="start-pane"]\') ? resolve(true) : setTimeout(check, 100); check(); })'));

  await crash([]);
  const [notice] = await sheets(1);
  assert.match(notice.message, /stopped unexpectedly and was reloaded/);
  assert.match(notice.detail, /since the last successful save/);
  assert.match(notice.detail, /Auto-Save waits for a pause in typing/);
  assert.match(notice.detail, /History/);
  assert.deepEqual(notice.buttons, []);
  assert.equal(await pageWorks(), true);
  console.log('OK  A crashed window reloads once and explains when Auto-Save writes and what may have been lost');

  await crash([0]);
  const [, ask, again] = await sheets(3);
  assert.deepEqual(ask.buttons, ['Reload', 'Quit']);
  assert.match(ask.detail, /since the last successful save/);
  assert.match(again.message, /was reloaded/);
  assert.equal(await pageWorks(), true);
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(20000) });
  await crash([1]);
  const [code] = await exited;
  assert.equal(code, 0);
  app = undefined;
  const log = (await readFile(join(profile, 'logs', 'diagnostics.log'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(log.filter((entry) => entry.kind === 'render-process-gone').length, 3);
  console.log('OK  Crashing again at once asks Reload or Quit, Quit exits cleanly, and each crash is logged');
} finally {
  if (app) await app.evaluate(({ app }) => app.exit(1)).catch(() => {});
  await rm(root, { recursive: true, force: true });
}
