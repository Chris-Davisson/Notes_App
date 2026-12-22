import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

/** Reader, Wiki and their lower editors share one undo history per file. */
const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-reading-undo-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const source = 'First sentence.[^1]\n\nA middle paragraph.[^2]\n\nLast one.\n\n[^1]: note one\n\n[^2]: note two\n';
const first = source.replace('First sentence.[^1]', 'First sentence.').replace('[^1]: note one\n\n', '');
const both = 'First sentence.\n\nA middle paragraph.\n\nLast one.\n\n';
const nested = 'First sentence.[^1]\n\nLast one.[^3]\n\n[^1]: note one[^2][^3]\n\n[^2]: inner note\n\n[^3]: shared note\n';
const mod = process.platform === 'darwin' ? 'Meta+' : 'Control+';
const pairs = [['reader', 'reader'], ['reader', 'article'], ['article', 'reader'], ['article', 'article']];
let app;
try {
  await mkdir(workspace);
  await mkdir(profile);
  const notes = ['Single', 'Removed', 'Mixed', ...pairs.map((_, i) => 'Pair' + i)];
  for (const name of notes) await writeFile(join(workspace, name + '.md'), source);
  await writeFile(join(workspace, 'Nested.md'), nested);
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
    await pane(i).locator('[data-source-line]').getByText(text).first().dblclick();
    await pane(i).getByTestId('reading-editor').locator('.cm-content').waitFor();
    await page.waitForFunction(t => {
      const node = window.getSelection()?.anchorNode;
      return (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line')?.textContent.includes(t);
    }, text);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  };
  const done = i => pane(i).getByTestId('reading-tools').getByRole('button', { name: 'Done', exact: true }).click();
  const remove = async i => {
    const label = pane(i).getByLabel('Side note 1', { exact: true }).first();
    const entry = pane(i).locator('.note-footnote').first();
    if (!await entry.isVisible()) await label.click();
    await entry.hover();
    await entry.getByLabel('Remove side note').click();
  };
  const button = (i, action) => pane(i).getByTestId('pane-' + action);
  const enabled = async (i, action, step) => assert.ok(await button(i, action).isEnabled(), step);

  await show('Single', ['reader']);
  await edit(0, 'Last one.');
  await page.keyboard.type(' Typed');
  await done(0);
  await saved('Single', source.replace('Last one.', 'Last one. Typed'));
  await enabled(0, 'undo', 'Undo stays available after Done');
  await page.keyboard.press(mod + 'z');
  await saved('Single', source, 'Reader undoes typing after Done');
  await page.keyboard.press(mod + 'Shift+z');
  await saved('Single', source.replace('Last one.', 'Last one. Typed'), 'Reader redoes typing');
  await view(0, 'markdown');
  await button(0, 'undo').click();
  await saved('Single', source, 'Markdown view undoes a Reader edit');

  await show('Nested', ['reader']);
  await remove(0);
  await saved('Nested', 'First sentence.\n\nLast one.[^3]\n\n[^3]: shared note\n', 'A removed note takes the notes only it cited');
  await page.keyboard.press(mod + 'z');
  await saved('Nested', nested, 'One undo restores them all');

  await show('Removed', ['reader']);
  await remove(0);
  await edit(0, 'Last one.');
  await enabled(0, 'undo', 'The lower editor can undo a margin change');
  await page.keyboard.type(' Typed');
  await saved('Removed', first.replace('Last one.', 'Last one. Typed'));
  await page.keyboard.press(mod + 'z');
  await saved('Removed', first, 'Typing is undone first');
  await page.keyboard.press(mod + 'z');
  await saved('Removed', source, 'Then the margin change');
  await done(0);

  await show('Mixed', ['reader', 'reader']);
  await edit(1, 'Last one.');
  await page.keyboard.type(' Typed');
  await remove(0);
  await saved('Mixed', first.replace('Last one.', 'Last one. Typed'));
  await enabled(1, 'undo', 'A margin change in another pane leaves the open editor its undo');
  await button(1, 'undo').click();
  await saved('Mixed', source.replace('Last one.', 'Last one. Typed'), 'The margin change is newest');
  await button(1, 'undo').click();
  await saved('Mixed', source, 'Then the typing');
  await done(1);
  console.log('OK  Reader margin and editor changes share undo');

  for (const [n, views] of pairs.entries()) {
    const name = 'Pair' + n;
    const label = views.join(' and ');
    await show(name, views);
    await edit(0, 'A middle paragraph.');
    await edit(1, 'First sentence.');
    await page.keyboard.type('HELLO', { delay: 30 });
    const hello = source.replace('[^1]\n', '[^1]HELLO\n');
    await saved(name, hello, label + ' keeps all typing');
    assert.ok(await pane(1).evaluate(el => el.contains(document.activeElement)), label + ' keeps focus');
    await done(1);
    await done(0);
    for (const [i, action, text] of [[0, 'undo', source], [1, 'redo', hello], [1, 'undo', source]]) {
      await button(i, action).click();
      await saved(name, text, label + ' ' + action + ' in pane ' + i);
    }
    if (views.includes('reader')) {
      const reader = views.indexOf('reader');
      const last = views.lastIndexOf('reader');
      await remove(reader);
      await saved(name, first, label + ' removes one note');
      await remove(last);
      await saved(name, both, label + ' removes the other note');
      for (const [i, action, text] of [[0, 'undo', first], [1, 'undo', source], [0, 'redo', first], [1, 'redo', both]]) {
        await button(i, action).click();
        await saved(name, text, label + ' margin ' + action + ' in pane ' + i);
      }
    }
    console.log('OK  ' + label + ' split panes keep typing and share undo');
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
