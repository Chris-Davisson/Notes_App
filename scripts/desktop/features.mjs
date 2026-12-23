/** Preset changes across the live shell and existing files, using a disposable profile. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-features-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const board = '{"nodes":[],"edges":[]}';
const files = {
  'Plain.md': '# Plain',
  'Guide.md': '---\nlayout: docs\n---\n# Setup\n\n## Install\n\nInstructions',
  'Wiki.md': '---\nlayout: article\n---\n# Article\n\n## Coast\n\nSand.\n\n## Hills\n\nGrass.',
  'Tasks.kanban': '## Todo\n\n- [ ] Review\n',
  'Map.canvas': board,
  'Plan.page': board,
};
let app;
try {
  await mkdir(workspace);
  for (const [name, text] of Object.entries(files)) await writeFile(join(workspace, name), text);
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(7000);
  const by = id => page.getByTestId(id);
  const open = name => page.locator(`.file-tree__row[data-path="${name}"]`).click();
  await by('start-pane').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 850));
  await by('open-settings').click();
  await by('settings-tab-features').click();
  const preset = by('settings-interface-preset');
  await preset.selectOption('standard');
  await by('new-terminal').waitFor({ state: 'hidden' });
  const picker = page.getByRole('button', { name: 'Choose what to create' });
  await picker.click();
  await page.locator('.workspace-picker').getByText('Kanban board').waitFor();
  await page.keyboard.press('Escape');
  await preset.selectOption('calm');
  await picker.click();
  const menu = page.locator('.workspace-picker');
  await menu.getByText('More…').waitFor();
  assert.equal(await menu.getByText('Kanban board').count(), 0);
  await menu.getByText('More…').click();
  await menu.getByText('Wiki article').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.settings__features summary').filter({ hasText: 'Writing' }).click();
  await by('settings-showPages').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="settings-interface-preset"]').value === 'custom');
  // Turn off every remaining group, including Canvas, and keep the workspace open.
  for (const group of await page.locator('.settings__features').all()) {
    if (!await group.evaluate(el => el.open)) await group.locator('summary').click();
    const toggle = group.getByRole('checkbox').first();
    if (!await toggle.isChecked()) {
      await toggle.click();
      await group.locator('input:not(:checked)').first().waitFor({ state: 'detached' });
    }
    await toggle.click();
    await group.locator('input:checked').first().waitFor({ state: 'detached' });
  }
  await open('Plain.md');
  await by('view-markdown').waitFor();
  assert.equal(await by('view-docs').count(), 0);
  await open('Guide.md');
  await by('docs-view').waitFor();
  await by('view-markdown').click();
  await by('view-docs').click();
  await by('docs-view').waitFor();
  await open('Wiki.md');
  await by('article-view').waitFor();
  await open('Tasks.kanban');
  await by('kanban-card-check').first().waitFor();
  await open('Plan.page');
  await by('notebook-page-sheet').waitFor();
  await open('Map.canvas');
  await by('whiteboard').waitFor();
  assert.equal(await by('bundle-selection').count(), 0);
  await page.evaluate(() => window.notesApi.invoke('settings:set', { interfacePreset: 'power' }));
  await by('new-terminal').waitFor();
  await by('bundle-selection').waitFor();
  await open('Wiki.md');
  const wiki = by('article-view');
  const more = page.getByRole('button', { name: 'More pane actions' });
  const resize = async width => {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 820), width);
    await page.waitForFunction(w => Math.abs(innerWidth - w) < 2, width);
  };
  const toggle = async wide => {
    const trigger = wiki.locator('.wiki-outline summary');
    const article = wiki.locator('.note-page');
    const list = wiki.locator('.wiki-outline nav');
    await trigger.waitFor();
    const before = await article.boundingBox();
    await trigger.press('Enter');
    await list.waitFor();
    const after = await article.boundingBox();
    const label = await trigger.boundingBox();
    const outline = await list.boundingBox();
    assert.ok(Math.abs(label.x - outline.x) < 1 && outline.y >= label.y + label.height);
    if (wide) {
      assert.deepEqual(after, before, 'The left outline leaves the article in place');
      assert.ok(outline.x + outline.width <= after.x);
    } else {
      assert.ok(outline.y + outline.height <= after.y);
    }
    const pane = await wiki.locator('.wiki-layout').boundingBox();
    assert.ok(Math.abs(after.x + after.width / 2 - pane.x - pane.width / 2) < 1);
    await wiki.getByRole('button', { name: 'Coast' }).click();
    assert.ok(await list.isVisible());
    await trigger.click();
    await list.waitFor({ state: 'hidden' });
  };
  for (const shellMode of ['workspace', 'notebook']) {
    for (const interfacePreset of ['calm', 'standard', 'power']) {
      await resize(1500);
      await page.evaluate(patch => window.notesApi.invoke('settings:set', patch), { shellMode, interfacePreset });
      await page.locator('.app-shell' + (shellMode === 'notebook' ? '.is-notebook' : ':not(.is-notebook)')).waitFor();
      await by('view-docs').waitFor({ state: interfacePreset === 'calm' ? 'detached' : 'visible' });
      await by('view-article').waitFor();
      assert.equal(await by('view-print').isVisible(), false);
      await wiki.locator('.wiki-rail').waitFor();
      await toggle(true);
      await more.click();
      await by('view-print').waitFor();
      assert.equal(await by('view-code').isVisible(), interfacePreset === 'power');
      assert.equal(await by('show-history').isVisible(), shellMode === 'workspace');
      assert.ok(await by('file-default-view').isVisible());
      await by('view-print').click();
      await by('print-view').waitFor();
      await by('view-article').click();
      await resize(850);
      await toggle(false);
      await more.press('Enter');
      await page.locator('.pane-tools:popover-open').getByTestId('view-markdown').click();
      await by('markdown-view').waitFor();
      await more.click();
      await by('view-article').click();
      await wiki.waitFor();
      console.log('OK  Header and Wiki contents', shellMode, interfacePreset);
    }
  }
  for (const [name, text] of Object.entries(files)) assert.equal(await readFile(join(workspace, name), 'utf8'), text);
  console.log('Feature presets and existing files passed');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
