/** One file in every look: HTML files, Print, and moving between looks. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-looks-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const long = Array.from({ length: 12 }, (_, i) => `## Mile ${i + 1}\n\n${'The light moved across the river. '.repeat(30)}\n\n`).join('');
const html = `<!doctype html>
<title>Falls | Trails</title>
<main onclick="document.title = 'clicked'">
<h1 id="falls">The falls</h1>
<p><a href="#trail%20access">Jump to access</a></p>
<p>Follow the <a href="River.md">river</a>.</p>
<h2>History</h2>
<p>Found in 1802.</p>
<h2 id="trail access">Access</h2>
<p><a href="#falls">Return to title</a></p>
<p>Open in May.</p>
</main>
<script>document.title = 'ran'; window.ran = true;</script>
`;
let app;
try {
  await mkdir(workspace);
  await mkdir(profile);
  await writeFile(join(workspace, 'River.md'), `---\nplace: "[[Lake]]"\n---\n# River\n\nThe source.[^a]\n\n${long}[^a]: Survey of 1987.\n`);
  await writeFile(join(workspace, 'Lake.md'), '# Lake\n\nStill water.\n');
  await writeFile(join(workspace, 'Title.md'), '# Title[^a]\n\nBody\n\n[^a]: Title source\n');
  await writeFile(join(workspace, 'Falls.html'), html);
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.getByTestId('start-pane').waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 800));
  await page.waitForFunction(() => Math.abs(innerWidth - 1600) < 2);
  const by = name => page.getByTestId(name);
  const open = name => page.locator(`.file-tree__row[data-path="${name}"]`).click();
  const show = async name => {
    await by('view-' + name).click();
    await by(name + '-view').waitFor();
    return by(name + '-view');
  };

  // The reading place follows the tab from one look to the next.
  await open('River.md');
  const links = by('links-panel');
  await links.getByText('Lake').first().waitFor();
  assert.equal(await links.getByText('Survey').count(), 0, 'a side note is not a link');
  const reader = await show('reader');
  await reader.locator('.reader-rail').getByRole('button', { name: 'Mile 7', exact: true }).click();
  for (const look of ['article', 'print', 'reader']) {
    await show(look);
    await page.waitForFunction(() => {
      const top = document.querySelector('.note-scroll').getBoundingClientRect().top;
      const heading = [...document.querySelectorAll('.note-page h2')].find(el => el.textContent === 'Mile 7');
      return Math.abs(heading.getBoundingClientRect().top - top) < 120;
    }).catch(() => assert.fail(look + ' keeps the place'));
  }
  console.log('OK  Reader, Wiki and Print keep the same place');

  // Print has contents, citations and source editing without any code of its own.
  const print = await show('print');
  await print.getByRole('button', { name: 'Table of contents' }).click();
  await print.locator('.note-popover').getByRole('button', { name: 'River', exact: true }).click();
  await print.getByRole('button', { name: 'Side note 1', exact: true }).press('Enter');
  await page.waitForFunction(() => document.activeElement?.matches('.note-ends li'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.matches('sup button'));
  await print.getByText('The source.').dblclick();
  await by('reading-editor').locator('.cm-content').waitFor();
  await page.waitForFunction(() => window.getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent.startsWith('The source.'));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  await page.keyboard.insertText(' Cold and clear.');
  await print.getByText('Cold and clear.').waitFor();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await print.getByText('Cold and clear.').waitFor({ state: 'detached' });
  await by('reading-tools').getByRole('button', { name: 'Done', exact: true }).click();
  const wiki = await show('article');
  await wiki.locator('.note-facts').getByText('Lake').click();
  await page.locator('[data-path="Lake.md"][data-testid="pane-ready"]').waitFor();
  console.log('OK  Print reads, cites and edits; the Wiki info box links');

  // An HTML file reads the same way. Nothing in it runs, and Edit opens its code.
  await open('Falls.html');
  for (const look of ['reader', 'article', 'print']) {
    const view = await show(look);
    assert.equal(await view.getByRole('heading', { level: 1 }).textContent(), 'The falls');
    await view.getByText('Jump to access').click();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Access');
    await view.getByText('Return to title').press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'The falls');
    await view.getByText('Found in 1802.').dblclick();
    assert.equal(await view.locator('.note-add-zone, .note-remove').count(), 0);
    assert.equal(await by('reading-editor').count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => [window.ran, /ran|clicked/.test(document.title)]), [undefined, false]);
  await by('print-view').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.monaco-editor').first().waitFor();
  await (await show('reader')).getByText('river', { exact: true }).click();
  await page.locator('[data-path="River.md"][data-testid="pane-ready"]').waitFor();
  assert.equal(await readFile(join(workspace, 'Falls.html'), 'utf8'), html);
  console.log('OK  HTML opens in every look, runs nothing and edits as Code');
  await open('Title.md');
  await show('reader');
  await reader.locator('.note-title [data-cite]').click();
  await reader.locator('header [data-note="a"]:focus').waitFor();
  await reader.getByRole('button', { name: 'Remove side note' }).click();
  await reader.locator('.note-title [data-cite]').waitFor({ state: 'detached' });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await reader.locator('header [data-note="a"]').getByText('Title source').waitFor();
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
