/** Exercise drag safeguards and opening preferences in an isolated workspace. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-preferences-'));
const workspace = join(root, 'Workspace');
const profile = join(root, 'Profile');
let app;
try {
  await mkdir(profile);
  await mkdir(join(workspace, 'Folder'), { recursive: true });
  const files = { 'Map.canvas': JSON.stringify({ nodes: [], edges: [] }), 'Test.md': '# Title', 'Folder/Inside.md': 'Child', 'Tune.wav': '', 'Clip.mp4': '', 'Board.md': '---\nkanban-plugin: board\n---\n\n## Inbox\n' };
  for (const [path, text] of Object.entries(files)) await writeFile(join(workspace, path), text);
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const by = (name) => page.getByTestId(name);
  const row = (name) => page.locator('.file-tree__row[data-path="' + name + '"]');
  await by('start-pane').waitFor();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  const sort = by('settings-tree-sort');
  await sort.waitFor();
  assert.equal(await page.locator('.file-tree__lock').count(), 0);
  await sort.selectOption('manual');
  const grip = row('Test.md').locator('.file-tree__grip');
  await grip.waitFor();
  const lock = page.getByRole('button', { name: 'Lock file positions' });
  await lock.click();
  await grip.waitFor({ state: 'detached' });
  assert.equal(await row('Test.md').evaluate(el => el.draggable), true);
  for (const mode of ['name', 'modified', 'created']) {
    await sort.selectOption(mode);
    await lock.waitFor({ state: 'detached' });
    assert.equal(await row('Test.md').evaluate(el => el.draggable), true);
    await sort.selectOption('manual');
    await lock.waitFor();
    assert.equal(await lock.getAttribute('aria-pressed'), 'true');
    assert.equal(await row('Test.md').evaluate(el => el.draggable), true);
  }
  await lock.click();
  await grip.waitFor();
  // A grip drop directly over a folder can only change sibling order.
  await grip.dragTo(row('Folder'), { targetPosition: { x: 20, y: 7 } });
  await page.waitForFunction(() => document.querySelector('.file-tree__row')?.dataset.path === 'Test.md');
  await row('Folder').click();
  await grip.dragTo(row('Folder/Inside.md'));
  assert.equal(await readFile(join(workspace, 'Test.md'), 'utf8'), '# Title');
  await by('settings-tab-general').click();
  const limits = by('history-limits');
  await limits.locator('summary').click();
  const editor = by('history-editorMiB');
  const apply = limits.getByRole('button', { name: 'Apply limits' });
  await editor.fill('0');
  assert.ok(await apply.isDisabled());
  await editor.fill('64');
  await limits.getByRole('alert').waitFor();
  await apply.click();
  await limits.getByText('History limits saved.').waitFor();
  assert.equal((await page.evaluate(() => window.notesApi.invoke('settings:get'))).historyLimits.editorMiB, 64);
  await limits.getByRole('button', { name: 'Use defaults' }).click();
  await apply.click();
  await limits.getByText('History limits saved.').waitFor();
  assert.equal((await page.evaluate(() => window.notesApi.invoke('settings:get'))).historyLimits.editorMiB, 128);
  await limits.locator('summary').click();
  console.log('OK  History limits validate, apply and reset in Settings');
  await by('default-view').selectOption('article');
  await page.getByLabel('Play audio on open').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="default-view"]').value === 'article' &&
    [...document.querySelectorAll('label')].some(el => el.textContent.includes('Play audio on open') && el.querySelector('input')?.checked));
  await row('Test.md').click();
  await by('article-view').waitFor();
  await row('Board.md').click();
  await by('view-kanban').waitFor();
  await row('Tune.wav').click();
  assert.equal(await page.locator('audio').evaluate(el => el.autoplay), true);
  await row('Clip.mp4').click();
  assert.equal(await page.locator('video').evaluate(el => el.autoplay), false);
  await row('Map.canvas').click();
  await by('whiteboard').waitFor();
  await lock.click();
  await grip.waitFor({ state: 'detached' });
  await row('Test.md').dragTo(row('Folder'));
  await row('Test.md').dragTo(by('whiteboard'));
  await by('whiteboard').locator('.wb-file__header[title="Test.md"]').waitFor();
  assert.equal(await readFile(join(workspace, 'Test.md'), 'utf8'), '# Title');
  console.log('OK  Locked files can be dropped onto a canvas but cannot be moved into a folder');
  console.log('OK  Tree lock, sibling-only drag, Article default, Kanban and independent media playback preferences');
} catch (error) {
  if (app) console.error(await (await app.firstWindow()).locator('body').innerText());
  throw error;
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
