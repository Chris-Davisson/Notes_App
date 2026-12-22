import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-reader-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const source = `---
summary: Following a mountain river from its source to the sea.
---
# Where the water goes

In September the river runs low enough to walk across. By then you can see the shape of the bed, a gentle staircase of gravel bars and narrow pools.[^one] The water is clear.

At the bend we stopped to study the [[Field guide]].[^two]

## Finding the headwaters

A river begins in many places. On the high ground, little threads of water run along the paths where the snow has only just melted.

![Upper valley](Valley.svg "The river winds through the upper valley at first light.")

> From here the valley looks like an open book.

| Station | Elevation | Observations | Season |
| --- | --- | --- | --- |
| Upper lake | 2,200 m | Falling water | Summer |

![[Valley.svg|A bend in the river]] ![A view upstream](Valley.svg)

${Array.from({length: 12}, (_, i) => '## Mile ' + (i + 1) + '\n\n' + 'The light shifted across the river. A heron waited on the far bank, its reflection trembling in the shallows.\n\n'.repeat(8)).join('')}

[^one]: By October this crossing is usually underwater. The first storms can raise the level several feet in just a few hours.

[^two]: We recorded the species and approximate size of each bird.
`;
let app;
try {
  await mkdir(workspace);
  await mkdir(profile);
  await writeFile(join(workspace, 'River.md'), source);
  await writeFile(join(workspace, 'Hills.md'), '---\ncover: Valley.svg\nsummary: A short hike\n---\n# Hills\n\nNear the falls.\n\n## Boulder\n\nAt the crest.\n');
  await writeFile(join(workspace, 'Valley.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="550" viewBox="0 0 700 275">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#92adb7"/><stop offset="0.52" stop-color="#ffe0ad"/></linearGradient>
      <linearGradient id="river" x2="0" y2="1"><stop stop-color="#ffedc4"/><stop offset="1" stop-color="#629ca8"/></linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0H700V275H0Z"/>
    <circle fill="#fff2d3" cx="442" cy="85" r="32"/>
    <path fill="#b7ad9c" d="M0 146L128 59L205 110L263 73L302 94L367 64L458 125L550 76L700 140V275H0Z"/>
    <path fill="#f3ddbf" d="M315 88L367 64L407 91L368 75L350 85L354 77Z"/>
    <path fill="#748e8f" d="M0 150L175 82L253 105L380 158L504 103L561 100L700 40V275H0Z"/>
    <path fill="#466a70" d="M0 67L55 91L124 114L164 117L345 169L451 159L536 122L602 121L700 90V275H0Z"/>
    <path fill="#25494a" d="M0 126Q310 197 407 169Q620 178 700 123V275H0Z"/>
    <path fill="url(#river)" d="M409 168Q248 179 381 185C661 197 45 196 302 238L560 275H131C-28 187 596 202 360 187Q237 179 409 168Z"/>
  </svg>`);
  await writeFile(join(workspace, 'Field guide.md'), '# Guide\n\nBirds of the Pacific Northwest.');
  const launch = () => electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  app = await launch();
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  const resize = async width => {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
    await page.waitForFunction(w => Math.abs(innerWidth - w) < 2, width);
  };
  const by = name => page.getByTestId(name);
  const view = async name => {
    const more = page.getByRole('button', { name: 'More pane actions' });
    if (await more.isVisible()) await more.click();
    await by('view-' + name).click();
  };
  await by('start-pane').waitFor();
  await resize(1500);
  await page.locator('.file-tree__row[data-path="River.md"]').click();
  await view('reader');
  const reader = by('reader-view');
  const scroll = reader.locator('.reader-scroll');
  const foot = reader.locator('.reader-footnote');
  await foot.first().waitFor();
  const first = await foot.first().boundingBox();
  assert.ok((await foot.last().boundingBox()).y >= first.y + first.height);
  const screenshot = async name => {
    if (process.env.READER_SHOTS) await reader.screenshot({ path: join(process.env.READER_SHOTS, name + '.png') });
  };
  await screenshot('night');
  const fileDefault = by('file-default-view');
  const openNote = name => page.locator('.file-tree__row[data-path="' + name + '"]').click();
  await fileDefault.check();
  if (process.env.READER_SHOTS) await page.locator('.app-shell__main .app-shell__header').first().screenshot({ path: join(process.env.READER_SHOTS, 'default.png') });
  await view('article');
  assert.equal(await fileDefault.isChecked(), false);
  await openNote('Field guide.md');
  await by('markdown-view').waitFor();
  assert.equal(await fileDefault.isChecked(), false);
  await openNote('River.md');
  await reader.waitFor();
  assert.equal(await fileDefault.isChecked(), true);
  await view('article');
  await fileDefault.check();
  await openNote('Field guide.md');
  await by('markdown-view').waitFor();
  await openNote('River.md');
  await by('article-view').waitFor();
  await by('article-view').locator('figcaption').filter({ hasText: 'The river winds through the upper valley at first light.' }).waitFor();
  await fileDefault.uncheck();
  await openNote('Field guide.md');
  await openNote('River.md');
  await by('markdown-view').waitFor();
  await view('reader');
  await reader.waitFor();
  await fileDefault.check();
  await reader.getByRole('button', { name: 'Reader appearance' }).click();
  const papers = reader.locator('.reader-papers span');
  const colors = await papers.evaluateAll(els => els.map(el => getComputedStyle(el).backgroundColor));
  assert.equal(new Set(colors).size, 8);
  for (const [i, color] of colors.entries()) {
    await papers.nth(i).click();
    assert.equal(await reader.evaluate(el => getComputedStyle(el).backgroundColor), color);
  }
  await reader.getByRole('button', { name: 'Sepia' }).click();
  await reader.getByLabel('Letter spacing').press('ArrowRight');
  await reader.getByLabel('Word spacing').press('PageUp');
  await screenshot('paper');
  await reader.getByLabel('Time remaining').uncheck();
  await page.keyboard.press('Escape');
  await screenshot('day');
  const photo = reader.locator('figure img').first();
  await photo.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.reader-page figure img')?.naturalWidth === 1400);
  await reader.locator('h2').first().evaluate(el => el.scrollIntoView());
  await screenshot('photo');
  await reader.locator('.reader-enlarge').first().click();
  const viewer = reader.getByRole('dialog', { name: 'Image preview' });
  const enlarged = viewer.locator('img');
  const fitted = await enlarged.boundingBox();
  await viewer.getByText('Zoom in').click();
  assert.ok((await enlarged.boundingBox()).width > fitted.width);
  await viewer.getByText('Fit image').click();
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  const pair = reader.locator('.reader-figures').last().locator('figure');
  assert.equal(await pair.count(), 2);
  const column = await reader.locator('.reader-page').boundingBox();
  assert.ok((await photo.boundingBox()).x > column.x + column.width);
  assert.ok((await pair.last().boundingBox()).y > (await pair.first().boundingBox()).y);
  const images = async placement => {
    await reader.getByRole('button', { name: 'Reader appearance' }).click();
    await reader.getByLabel('Images', { exact: true }).selectOption(placement);
    await page.keyboard.press('Escape');
  };
  await images('inline');
  assert.ok((await photo.boundingBox()).x < column.x + column.width);
  assert.ok((await pair.last().boundingBox()).x > (await pair.first().boundingBox()).x);
  await images('side');
  await page.waitForFunction(() => document.querySelector('.reader-margin .reader-figures')?.getBoundingClientRect().left > document.querySelector('.reader-page').getBoundingClientRect().right);
  await scroll.evaluate(el => { el.scrollTop = 0; });
  const wiki = reader.locator('[data-wiki]');
  await page.waitForFunction(() => document.querySelector('.reader-scroll').scrollTop === 0);
  await wiki.hover();
  await reader.getByText('Birds of the Pacific Northwest.').waitFor();
  await wiki.click();
  await reader.locator('.reader-pinned').waitFor();
  await reader.locator('.reader-pinned').getByText('Close').click();
  await resize(400);
  await foot.first().waitFor({ state: 'hidden' });
  await reader.getByLabel('Footnote 1', { exact: true }).click();
  await foot.first().waitFor();
  await screenshot('narrow');
  await photo.scrollIntoViewIfNeeded();
  await screenshot('narrow-photo');
  assert.ok((await pair.last().boundingBox()).y > (await pair.first().boundingBox()).y);
  assert.ok(await photo.evaluate(el => el.clientWidth <= el.closest('article').clientWidth));
  await scroll.evaluate(el => { el.scrollTop = 0; });
  await wiki.click();
  await reader.locator('.reader-inline-pin').getByText('Birds of the Pacific Northwest.').waitFor();
  await reader.locator('.reader-inline-pin').getByText('Close').click();
  assert.ok(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth));
  await resize(1500);
  const para = reader.locator('[data-prose="0"] p');
  await para.evaluate(el => {
    const range = document.createRange();
    range.setStart(el.firstChild, el.firstChild.length - 6);
    range.setEnd(el.lastChild, 10);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  assert.equal(await reader.locator('.reader-draft q').textContent(), 'pools. The water');
  await reader.locator('.reader-draft').getByText('Cancel').click();
  const selection = await para.evaluate(el => {
    const range = document.createRange();
    range.setStart(el.firstChild, 3);
    range.setEnd(el.firstChild, 12);
    const rect = range.getBoundingClientRect();
    return { x: rect.left, y: rect.top + rect.height / 2, end: rect.right };
  });
  await page.mouse.move(selection.x, selection.y);
  await page.mouse.down();
  await page.mouse.move(selection.end, selection.y, { steps: 6 });
  await page.mouse.up();
  await reader.getByLabel('Margin note').fill('Check this date');
  await reader.getByRole('button', { name: 'Highlight', exact: true }).click();
  await reader.getByText('Check this date').waitFor();
  await page.waitForFunction(() => CSS.highlights.get('reader-mark')?.size);
  await screenshot('highlight');
  await reader.locator('.reader-rail').getByText('Mile 7', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.reader-scroll').scrollTop > 1000);
  const top = await scroll.evaluate(el => el.scrollTop);
  await reader.locator('h2').filter({ hasText: /^Mile 7$/ }).dblclick();
  await by('reading-editor').locator('.cm-content').waitFor();
  assert.equal(await reader.locator('[contenteditable=true]').count(), 0);
  await page.waitForFunction(() => window.getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent.includes('Mile 7'));
  await reader.waitFor();
  await page.keyboard.press('Escape');
  await by('reading-tools').waitFor({ state: 'detached' });
  await reader.waitFor();
  await page.waitForFunction(t => Math.abs(document.querySelector('.reader-scroll').scrollTop - t) < 3, top);
  assert.equal(await reader.getAttribute('data-paper'), 'sepia');
  assert.equal(await reader.locator('.reader-time').count(), 0);
  await openNote('Hills.md');
  await view('article');
  const article = by('article-view');
  const cover = article.locator('.article__infobox img');
  await cover.waitFor();
  const url = await cover.getAttribute('src');
  const editor = by('reading-tools');
  const done = editor.getByRole('button', { name: 'Done', exact: true });
  const atLine = async text => page.waitForFunction(t => {
    const node = window.getSelection()?.anchorNode;
    return (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line')?.textContent.includes(t);
  }, text);
  await article.getByText('At the crest.').dblclick();
  await atLine('At the crest.');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  await page.keyboard.insertText(' Near the sun.');
  const mod = process.platform === 'darwin' ? 'Meta+' : 'Control+';
  await article.getByText('At the crest. Near the sun.').waitFor();
  assert.equal(await article.locator('[contenteditable=true]').count(), 0);
  await page.keyboard.press(mod + 'z');
  await article.getByText('At the crest.', { exact: true }).waitFor();
  await page.keyboard.press(mod + 'Shift+z');
  await article.getByText('At the crest. Near the sun.', { exact: true }).waitFor();
  await done.click();
  await article.getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.waitFor();
  await article.getByText('Boulder', { exact: true }).dblclick();
  await atLine('Boulder');
  await done.click();
  await view('reader');
  const hero = reader.locator('.reader-cover img');
  await hero.waitFor();
  assert.equal(await hero.getAttribute('src'), url);
  assert.ok((await hero.boundingBox()).x > column.x + column.width);
  const plus = reader.getByRole('button', { name: 'Add to margin' }).first();
  const picker = reader.getByRole('dialog', { name: 'Add to margin' });
  await reader.locator('.reader-add-zone').first().hover();
  assert.equal(await plus.evaluate(el => getComputedStyle(el).opacity), '1');
  await plus.click();
  await picker.getByLabel('Side note').fill('Check the bridge.');
  await picker.getByRole('button', { name: 'Add', exact: true }).click();
  await foot.getByText('Check the bridge.').hover();
  await reader.getByLabel('Remove side note').click();
  await foot.waitFor({ state: 'detached' });
  assert.ok(await scroll.evaluate(el => el === document.activeElement));
  await page.keyboard.press(mod + 'z');
  await foot.getByText('Check the bridge.').waitFor();
  await page.keyboard.press(mod + 'Shift+z');
  await foot.waitFor({ state: 'detached' });
  await plus.click();
  await picker.getByRole('button', { name: 'Image', exact: true }).click();
  await picker.getByLabel('Workspace image').selectOption('Valley.svg');
  await picker.getByLabel('Image caption').fill('View from the ridge');
  await picker.getByRole('button', { name: 'Add', exact: true }).click();
  await reader.getByText('View from the ridge', { exact: true }).hover();
  await reader.getByLabel('Remove image', { exact: true }).click();
  await reader.getByText('View from the ridge', { exact: true }).waitFor({ state: 'detached' });
  await hero.waitFor();
  await reader.getByRole('button', { name: 'Edit', exact: true }).click();
  await atLine('Near the falls.');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  await page.keyboard.insertText(' New trail.');
  await reader.getByText('Near the falls. New trail.').waitFor();
  if (process.env.READER_SHOTS) await page.locator('.reading-pane').screenshot({ path: join(process.env.READER_SHOTS, 'reader-editor.png') });
  await editor.getByText('Footnote', { exact: true }).click();
  await editor.getByLabel('Footnote text').fill('Bring water.');
  await editor.getByText('Add', { exact: true }).click();
  await foot.getByText('Bring water.').waitFor();
  if (process.env.READER_SHOTS) await page.locator('.reading-pane').screenshot({ path: join(process.env.READER_SHOTS, 'edit.png') });
  await done.click();
  await resize(400);
  await reader.locator('h2').filter({ hasText: /^Boulder$/ }).dblclick();
  await atLine('Boulder');
  assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  await by('reading-editor').waitFor({ state: 'detached' });
  await resize(1500);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await view('article');
  await article.locator('.article__ref').click();
  await article.locator('[data-note="1"]:focus').getByText('Bring water.').waitFor();
  await openNote('River.md');
  await reader.waitFor();
  await view('markdown');
  await by('markdown-view').waitFor();
  const saved = await readFile(join(workspace, 'Hills.md'), 'utf8');
  assert.ok(saved.includes('summary: A short hike') && saved.includes('## Boulder') && saved.includes('cover: Valley.svg'), saved);
  assert.ok(saved.includes('Near the falls. New trail.[^1]') && saved.includes('[^1]: Bring water.') && saved.includes('At the crest. Near the sun.'), saved);
  await app.close();
  app = await launch();
  const restored = await app.firstWindow();
  restored.setDefaultTimeout(8000);
  restored.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1500, 800));
  const reopened = restored.getByTestId('reader-view');
  await reopened.waitFor();
  assert.equal(await restored.getByTestId('file-default-view').isChecked(), true);
  await restored.waitForFunction(t => Math.abs(document.querySelector('.reader-scroll').scrollTop - t) < 3, top);
  assert.equal(await reopened.getAttribute('data-paper'), 'sepia');
  const spacing = await reopened.locator('[data-prose="0"] p').evaluate(el => {
    const css = getComputedStyle(el);
    return [parseFloat(css.letterSpacing), parseFloat(css.wordSpacing)];
  });
  assert.ok(spacing.every(value => value > 0));
  await reopened.getByText('Check this date').click();
  await reopened.getByText('Remove', { exact: true }).click();
  await restored.waitForFunction(() => !CSS.highlights.get('reader-mark')?.size);
  assert.equal(await readFile(join(workspace, 'River.md'), 'utf8'), source);
  assert.deepEqual(errors, []);
  console.log('OK  Reader layout, wiki preview, preferences, highlights, editing and position');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
