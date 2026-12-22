import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

/** Only the editor can change the note, including through undo and redo. */
const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-reading-undo-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const source = 'First sentence.[^1]\n\nA middle paragraph.[^2]\n\nLast one.\n\n[^1]: note one\n\n[^2]: note two\n';
const mod = process.platform === 'darwin' ? 'Meta+' : 'Control+';
const pairs = ['reader', 'article', 'docs', 'print'].map(look => ['markdown', look]);
let app;
try {
  await mkdir(workspace);
  await mkdir(profile);
  const notes = ['Single', ...pairs.map((_, i) => 'Pair' + i)];
  for (const name of notes) await writeFile(join(workspace, name + '.md'), source);
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.getByTestId('start-pane').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 800));
  const pane = i => page.locator('.pane').nth(i);
  const saved = async (name, expected, step) => {
    let text;
    for (let i = 0; i < 60; i++) {
      text = await readFile(join(workspace, name + '.md'), 'utf8');
      if (text === expected) return;
      await page.waitForTimeout(100);
    }
    assert.equal(text, expected, step);
  };
  const view = async (i, name) => {
    await pane(i).locator('.pane__tab').first().click();
    const button = page.getByTestId('view-' + name);
    const more = page.locator('.pane.is-active').getByRole('button', { name: 'More pane actions' });
    if (await more.isVisible()) await more.click();
    await button.last().click();
    await pane(i).getByTestId(name + '-view').waitFor();
  };
  const show = async (name, views) => {
    while (await page.locator('.pane').count() > 1) {
      const count = await page.locator('.pane').count();
      await pane(count - 1).locator('.pane__tab-close').first().click();
      await page.waitForFunction(n => document.querySelectorAll('.pane').length < n, count);
    }
    await page.locator('.file-tree__row[data-path="' + name + '.md"]').click();
    await page.locator('.pane__tab.is-active').filter({ hasText: name }).waitFor();
    await view(0, views[0]);
    if (views.length > 1) {
      await page.keyboard.press(mod + 'Backslash');
      await pane(1).waitFor();
      await view(1, views[1]);
    }
  };
  const edit = async (i, text) => {
    await pane(i).locator('.cm-line').filter({ hasText: text }).first().click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  };
  const button = (i, action) => pane(i).getByTestId('pane-' + action);
  await show('Single', ['markdown']);
  await edit(0, 'Last one.');
  await page.keyboard.type(' Typed');
  await saved('Single', source.replace('Last one.', 'Last one. Typed'));
  await view(0, 'print');
  await pane(0).locator('.note-scroll').focus();
  await page.keyboard.press(mod + 'z');
  await pane(0).getByText('Last one. Typed').waitFor();
  await view(0, 'markdown');
  await button(0, 'undo').click();
  await saved('Single', source, 'Markdown undo survives a round trip through Print');

  for (const [n, views] of pairs.entries()) {
    const name = 'Pair' + n;
    const label = views.join(' and ');
    await show(name, views);
    await edit(0, 'A middle paragraph.');
    await page.keyboard.type('HELLO', { delay: 30 });
    const hello = source.replace('paragraph.[^2]', 'paragraph.[^2]HELLO');
    await saved(name, hello, label + ' keeps typing');
    const mirror = pane(1).locator('.note-scroll');
    await mirror.getByText(/HELLO/).first().waitFor();
    await mirror.focus();
    await page.locator('.pane.is-active .note-scroll:focus').waitFor();
    await page.keyboard.press(mod + 'z');
    assert.equal(await pane(1).locator('[data-testid="pane-undo"]:enabled').count(), 0);
    assert.ok(await button(0, 'undo').isEnabled(), 'Reading must leave the other editor’s undo intact');
    await button(0, 'undo').click();
    await saved(name, source, label + ' editor undo');
    await mirror.getByText(/HELLO/).first().waitFor({ state: 'detached' });
    await button(0, 'redo').click();
    await saved(name, hello, label + ' editor redo');
    await mirror.getByText(/HELLO/).first().waitFor();
    console.log('OK  ' + label + ' reflects edits without exposing undo');
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
