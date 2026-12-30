import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(tmpdir(), 'scratch-test-'));
const workspace = join(root, 'Workspace');
const profile = join(root, 'profile');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const raw =
  '# Test\n\n**bold** and [docs](https://example.org)  \n\n- item\n\n```json\n  {"value":"**literal**"}\n```\n' +
  '\nMore 日本語\n'.repeat(900);
let app, page, editor;
const button = (name) => page.locator('.scratch').getByRole('button', { name, exact: true });
const key = (k) => page.keyboard.press(k);
async function launch() {
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  await page.getByTestId('toggle-scratch').waitFor();
  await key(mod + '+Shift+j');
  editor = page.locator('.scratch .cm-content').first();
  await editor.waitFor();
  assert(await editor.evaluate((e) => e === document.activeElement));
}
async function paste(s) {
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), s);
  await key(mod + '+v');
}
async function verify(s) {
  await button('Copy Markdown').click();
  await page.waitForFunction(async (text) => (await navigator.clipboard.readText()) === text, s);
}
try {
  await mkdir(workspace);
  await writeFile(join(workspace, 'note.md'), 'untouched');
  await launch();
  await paste(raw);
  await key(mod + '+Home');
  await key(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await editor.locator('.md-strong').first().waitFor();
  assert.equal(await editor.locator('.md-strong').first().textContent(), 'bold');
  await editor.locator('.md-strong').first().dblclick();
  await key(mod + '+c');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === '**bold**');
  assert(await page.evaluate(async () => (await navigator.clipboard.read())[0].types.includes('text/html')));
  // Chromium's native Copy command is also used by the context-menu role.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy());
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === '**bold**');
  await key(mod+'+x');
  await verify(raw.replace('**bold**', ''));
  await editor.focus();
  await key(mod+'+z');
  await button('Source').click();
  await verify(raw);
  await button('Source').click();
  await app.close();
  await launch();
  await verify(raw);
  await button('Margin').click();
  await page.locator('.scratch-margin .cm-content').waitFor();
  await paste('private margin');
  await key(mod + '+a');
  await key(mod + '+c');
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'private margin');
  await verify(raw);
  await button('New').click();
  await page.locator('.scratch-margin').waitFor({ state: 'hidden' });
  await page.keyboard.type('Second');
  await button('Recent').click();
  await page.locator('.scratch-recent button').first().click();
  await verify(raw);
  await app.close();
  await launch();
  await verify(raw);
  await button('Margin').click();
  await page.locator('.scratch-margin').getByText('private margin').waitFor();
  await button('Recent').click();
  await page.locator('.scratch-recent button').filter({ hasText: 'Second' }).click();
  await verify('Second');
  assert.equal(await readFile(join(workspace, 'note.md'), 'utf8'), 'untouched');
  assert.deepEqual(
    (await readdir(workspace)).filter((n) => n.endsWith('.md')),
    ['note.md'],
  );
  assert.equal(await button('Compare').count(), 0);
  await editor.focus();
  await key(mod + '+a');
  await paste('New paste');
  assert.equal(await button('Compare').count(), 0);
  await button('Recent').click();
  await page.locator('.scratch-recent button').first().click();
  await verify(raw);
  await editor.focus();
  await key(mod + '+a');
  await paste('# Saved / **copy**?\n\nchanged  \n');
  const changed = '# Saved / **copy**?\n\nchanged  \n';
  await button('Compare').click();
  await page.locator('.scratch-diff .added').first().waitFor();
  await page.locator('.scratch-diff .removed').first().waitFor();
  await button('Copy original').click();
  await page.waitForFunction(async (text) => (await navigator.clipboard.readText()) === text, raw);
  await button('Restore original').click();
  await verify(raw);
  await editor.focus();
  await key(mod + '+z');
  await verify(changed);
  await button('Margin').click();
  await page.locator('.scratch-margin').getByText('private margin').waitFor();
  for (const name of ['Saved copy.md', 'Saved copy 2.md']) {
    await button('Keep').click();
    await page.locator('.scratch [role=status]').filter({ hasText: name }).waitFor();
    assert.equal(await readFile(join(workspace, name), 'utf8'), changed);
    await page.locator('.file-tree__row[data-path="' + name + '"]').waitFor();
  }
  await verify(changed);
  await button('Close Scratch').click();
  await editor.waitFor({ state: 'detached' });
  await page.getByTestId('shell-mode-toggle').click();
  await page.getByTestId('binder-section-root').click();
  await page.getByTestId('binder-page').filter({ hasText: 'Saved copy 2' }).waitFor();
  await key(mod + '+Shift+p');
  await page.getByTestId('palette-commands').locator('input').fill('Toggle Scratch');
  await key('Enter');
  await verify(changed);
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await button('New').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scratch text');
  await page.keyboard.type('T');
  await key(mod + '+z');
  await paste('Pasted after undo');
  await verify('Pasted after undo');
  assert.equal(await button('Compare').count(), 0);
  await key(mod + '+Alt+s');
  const resize = page.getByRole('separator', { name: 'Resize Scratch' });
  await resize.press('ArrowLeft');
  const width = await resize.getAttribute('aria-valuenow');
  await button('Close Scratch').click();
  await editor.waitFor({ state: 'detached' });
  await page.getByTestId('toggle-scratch').click();
  await verify('Pasted after undo');
  assert.equal(await resize.getAttribute('aria-valuenow'), width);
  assert.equal((await readdir(workspace)).filter((name) => name.endsWith('.md')).length, 3);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(650, 620));
  await page.waitForFunction(() => window.innerWidth < 900);
  assert(await page.locator('.scratch header').evaluate((e) => e.scrollWidth <= e.clientWidth));
  await button('Margin').click();
  assert.equal(await editor.isVisible(), false);
  await button('Margin').click();
  await verify('Pasted after undo');
  // Force a private save failure without changing any workspace permissions.
  await button('Close Scratch').click();
  await editor.waitFor({ state: 'detached' });
  await key(mod + '+Shift+j');
  await editor.waitFor();
  const local = join(profile, 'scratch.json');
  await rename(local, local + '.test');
  await mkdir(local);
  await key(mod + '+a');
  await page.keyboard.type('Recover me');
  const retry = button('Save failed · Retry');
  await retry.waitFor();
  await verify('Recover me');
  await rm(local, { recursive: true });
  await rename(local + '.test', local);
  await retry.click();
  await retry.waitFor({ state: 'hidden' });
  await button('Close Scratch').click();
  await editor.waitFor({ state: 'detached' });
  await key(mod + '+Shift+j');
  await verify('Recover me');
  // Cut in Source takes the selection, not the same length from the top.
  await button('New').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scratch text');
  await paste('keep this first line\ncut me');
  await button('Source').click();
  await key('Shift+Home');
  await key(mod + '+x');
  await verify('keep this first line\n');
  // Hiding the margin keeps its undo history.
  await button('Margin').click();
  await page.keyboard.type('undo me');
  await button('Margin').click();
  await button('Margin').click();
  await key(mod + '+z');
  await page.waitForFunction(() => !document.querySelector('.scratch-margin .cm-content').textContent.includes('undo me'));
  console.log('Scratch checks passed');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
