import { chooseView } from './pane-actions.mjs';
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
  const example = 'const config = {\n  url: "' + 'x'.repeat(160) + '"\n};';
  const guide = '---\nlayout: docs\nsummary: Client setup\ntags: [API]\n---\n# Client SDK\n\n## Setup\n\n' +
    ':::tabs\n```ts TypeScript {2}: Configure the URL\n' + example + '\n```\n```js JavaScript\nconst url = 1;\n```\n:::\n\n' +
    ':::details Troubleshooting\nCheck the port.\n:::\n\nSee [[River]] and [options](#options).\n\n### Options\n\n| Key | Type |\n| --- | --- |\n| url | string |\n\n' + long;
  await writeFile(join(workspace, 'Guide.md'), guide);
  await writeFile(join(workspace, 'Starter.md'), await readFile(new URL('../../docs/software-note.md', import.meta.url)));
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
    await chooseView(page, name);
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
  for (const look of ['article', 'docs', 'print', 'reader']) {
    await show(look);
    await page.waitForFunction(() => {
      const top = document.querySelector('.note-scroll').getBoundingClientRect().top;
      const heading = [...document.querySelectorAll('.note-page h2')].find(el => el.textContent === 'Mile 7');
      return Math.abs(heading.getBoundingClientRect().top - top) < 120;
    }).catch(() => assert.fail(look + ' keeps the place'));
  }
  console.log('OK  Reader, Wiki, Docs and Print keep the same place');

  // Print supports navigation and citations while staying read-only.
  const print = await show('print');
  await print.getByRole('button', { name: 'Table of contents' }).click();
  await print.locator('.note-popover').getByRole('button', { name: 'River', exact: true }).click();
  await print.getByRole('button', { name: 'Side note 1', exact: true }).press('Enter');
  await page.waitForFunction(() => document.activeElement?.matches('.note-ends li'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.matches('sup button'));
  await print.getByText('The source.').dblclick();
  assert.equal(await print.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
  assert.equal(await page.locator('.cm-content, .monaco-editor').count(), 0);
  const wiki = await show('article');
  await wiki.locator('.note-facts').getByText('Lake').click();
  await page.locator('[data-path="Lake.md"][data-testid="pane-ready"]').waitFor();
  console.log('OK  Print reads and cites; the Wiki info box links');

  // A side note written in Markdown shows in Reader, and one undo takes it back.
  const editor = page.locator('.md-view .cm-content');
  await editor.getByText('Still water.').click();
  await page.keyboard.press('End');
  await by('format-sideNote').click();
  await page.keyboard.insertText('Measured');
  // Looking back at the text keeps what was written.
  await editor.getByText('Still water.').click();
  await page.keyboard.press('End');
  const field = by('format-note-input');
  assert.equal(await field.inputValue(), 'Measured');
  await field.fill('Measured in spring.');
  await field.press('Enter');
  await field.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.matches('.cm-content'));
  const lake = await show('reader');
  await lake.getByRole('button', { name: 'Side note 1', exact: true }).waitFor();
  await lake.locator('.note-footnote').getByText('Measured in spring.').waitFor();
  await show('markdown');
  await editor.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await page.waitForFunction(() => !document.querySelector('.md-view .cm-content').textContent.includes('[^1]'));
  assert.equal(await editor.getByText('Measured in spring.').count(), 0);
  console.log('OK  The Markdown toolbar adds a side note');

  // An HTML file reads the same way. Nothing runs and editing requires a separate view.
  await open('Falls.html');
  for (const look of ['reader', 'article', 'docs', 'print']) {
    const view = await show(look);
    assert.equal(await view.getByRole('heading', { level: 1 }).textContent(), 'The falls');
    await view.getByText('Jump to access').click();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Access');
    await view.getByText('Return to title').press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'The falls');
    await view.getByText('Found in 1802.').dblclick();
    assert.equal(await view.locator('.note-add-zone, .note-remove').count(), 0);
    assert.equal(await view.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
    assert.equal(await page.locator('.cm-content, .monaco-editor').count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => [window.ran, /ran|clicked/.test(document.title)]), [undefined, false]);
  await chooseView(page, 'code');
  await page.locator('.monaco-editor').first().waitFor();
  await (await show('reader')).getByText('river', { exact: true }).click();
  await page.locator('[data-path="River.md"][data-testid="pane-ready"]').waitFor();
  assert.equal(await readFile(join(workspace, 'Falls.html'), 'utf8'), html);
  console.log('OK  HTML opens in every look, runs nothing and edits as Code');
  await open('Title.md');
  await show('reader');
  await reader.locator('.note-title [data-cite]').click();
  await reader.locator('header [data-note="a"]:focus').waitFor();
  assert.equal(await reader.getByRole('button', { name: 'Remove side note' }).count(), 0);
  await reader.locator('header [data-note="a"]').getByText('Title source').waitFor();
  await open('Guide.md');
  const docs = by('docs-view');
  await docs.locator('.docs-rail').waitFor();
  await docs.locator('.tok-keyword').first().waitFor();
  assert.equal(await docs.locator('pre code').textContent(), example);
  // Capture writes in this isolated window without touching the user's clipboard.
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    value: async value => { window.example = value; }, configurable: true,
  }));
  await docs.getByRole('button', { name: 'Copy', exact: true }).click();
  await docs.getByText('Copied', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.example), example);
  assert.ok(await docs.locator('.docs-mark').count());
  // The shared button reset must not flatten the look's own spacing.
  const padding = target => target.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  assert.ok(await padding(docs.getByRole('button', { name: 'Wrap' })) > 0);
  const outline = docs.locator('.docs-rail nav button');
  assert.ok(await padding(outline.filter({ hasText: 'Options' })) > await padding(outline.first()));
  const ts = docs.getByRole('tab', { name: 'TypeScript' });
  await ts.press('ArrowRight');
  assert.equal(await docs.locator('pre code').textContent(), 'const url = 1;');
  await ts.click();
  await docs.getByText('Troubleshooting').click();
  await docs.getByText('Check the port.').waitFor();
  await docs.getByText('River', { exact: true }).hover();
  await docs.locator('.note-preview').waitFor();
  await docs.locator('.note-preview').getByText('Close').click();
  await docs.getByRole('button', { name: 'Copy link #options' }).click();
  assert.equal(await page.evaluate(() => window.example), '#options');
  await docs.getByRole('link', { name: 'options', exact: true }).click();
  await docs.locator('h3:focus').waitFor();
  const search = docs.getByRole('searchbox');
  await search.fill('Mile 4');
  assert.equal(await docs.locator('.docs-rail nav button').count(), 1);
  await docs.locator('.docs-rail').getByText('Mile 4').click();
  await docs.locator('.docs-rail [aria-current]', { hasText: 'Mile 4' }).waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(870, 800));
  await docs.getByRole('button', { name: 'Table of contents' }).click();
  await docs.locator('.note-popover').getByText('Setup', { exact: true }).click();
  assert.ok(await docs.locator('pre').evaluate(el => el.scrollWidth > el.clientWidth));
  assert.ok(await docs.locator('.note-scroll').evaluate(el => el.scrollWidth === el.clientWidth));
  await docs.getByRole('button', { name: 'Wrap' }).click();
  assert.ok(await docs.locator('pre').evaluate(el => el.scrollWidth === el.clientWidth));
  await docs.getByText('Client setup').dblclick();
  assert.equal(await page.locator('.cm-content, .monaco-editor').count(), 0);
  assert.equal(await readFile(join(workspace, 'Guide.md'), 'utf8'), guide);
  console.log('OK  Docs opens automatically, highlights and copies code, and adapts to narrow panes');
  await open('Starter.md');
  await docs.locator('.note-title', { hasText: 'Local API client' }).waitFor();
  assert.equal(await docs.locator('.docs-step').count(), 2);
  assert.equal(await docs.locator('.docs-details').count(), 3);
  await docs.getByRole('tab', { name: 'Python' }).click();
  await docs.locator('.docs-tabs pre', { hasText: 'urlopen' }).waitFor();
  await docs.getByText('GET /health', { exact: true }).click();
  await docs.locator('.docs-api td', { hasText: '503' }).waitFor();
  assert.equal(await docs.locator('.note-page').getByText(':::', { exact: true }).count(), 0);
  const appearance = docs.getByRole('button', { name: 'Appearance', exact: true });
  const options = docs.locator('.note-options');
  const articleWidth = () => docs.locator('.note-page').evaluate(el => el.clientWidth);
  const code = docs.locator('.docs-tabs pre');
  await appearance.click();
  await options.getByRole('button', { name: 'Sepia' }).click();
  await options.getByLabel('Typeface').selectOption('serif');
  await options.getByRole('slider', { name: 'Text size' }).press('ArrowRight');
  await options.getByRole('slider', { name: 'Code size' }).press('ArrowRight');
  await options.getByLabel('Wrap long lines').click();
  await docs.locator('.docs-tabs pre[data-wrap=true]').waitFor();
  assert.equal(await code.evaluate(el => getComputedStyle(el).fontSize), '15px');
  assert.equal(await docs.locator('.note-page').evaluate(el => getComputedStyle(el).fontSize), '17px');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 800));
  await page.waitForFunction(() => Math.abs(innerWidth - 600) < 2);
  assert.ok(await options.evaluate(el => {
    const panel = el.closest('.note-popover');
    const rect = panel.getBoundingClientRect();
    const pane = el.closest('.note').getBoundingClientRect();
    return panel.scrollWidth <= panel.clientWidth && rect.left >= pane.left && rect.right <= pane.right;
  }), 'Appearance stays inside a narrow pane');
  await appearance.click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 800));
  await docs.locator('.docs-index').waitFor();
  const wide = await articleWidth();
  assert.ok(wide > 850);
  await appearance.click();
  await options.getByRole('button', { name: 'Reading' }).click();
  assert.ok(await articleWidth() < wide);
  await options.getByRole('button', { name: 'Full width' }).click();
  await options.getByLabel('Show outline on wide screens').click();
  await docs.locator('.docs-index').waitFor({ state: 'hidden' });
  assert.ok(await articleWidth() > wide);
  await page.keyboard.press('Escape');
  await show('reader');
  assert.equal(await reader.getAttribute('data-paper'), 'auto');
  await show('docs');
  await docs.locator('.docs-tabs pre[data-wrap=true]').waitFor();
  assert.equal(await docs.getAttribute('data-paper'), 'sepia');
  assert.equal(await docs.getAttribute('data-layout'), 'full');
  assert.equal(await docs.getAttribute('data-outline'), 'false');
  await appearance.click();
  await options.getByRole('button', { name: 'Reset appearance' }).click();
  await docs.locator('.docs-index').waitFor();
  assert.equal(await docs.getAttribute('data-paper'), 'auto');
  assert.equal(await docs.getAttribute('data-layout'), 'wide');
  await docs.locator('.docs-tabs pre[data-wrap=false]').waitFor();
  console.log('OK  Docs appearance, code wrapping and outline persist independently of Reader and reset');
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
