import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

/** Contents, citations, read-only content and narrow panes, the same way in Reader and Wiki. */
const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-reading-navigation-'));
const workspace = join(root, 'Library');
const profile = join(root, 'Profile');
const filler = 'The light shifted across the river. A heron waited on the far bank, its reflection trembling.\n\n'.repeat(9);
const source = `---
title: River
summary: A short trip
cover: "[[Valley.svg|Cover caption]]"
place: North
---
Opening words with a citation[^a].

![Alt one](Valley.svg "Title one")
![Alt two](Valley.svg "Title two")

## Camp

> [!note] Callout title
> Callout body text.

| Station | Elevation | Observations | Season | Another wide column | And another |
| --- | --- | --- | --- | --- | --- |
| Upperlakestation | 2,200 | Fallingwaterobservations | Summer | Longunbrokenvalue | Morelongvalue |

${filler}### Nested stop

Second[^b] words.

${filler}## Last

The end.

[^a]: Note alpha cites another[^c].

[^b]: Note beta.

[^c]: Inner note.
`;
let app;
try {
  await mkdir(workspace);
  await mkdir(profile);
  await writeFile(join(workspace, 'Note.md'), source);
  await writeFile(join(workspace, 'Valley.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="teal"/></svg>');
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.getByTestId('start-pane').waitFor();
  const resize = async width => {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
    await page.waitForFunction(w => Math.abs(innerWidth - w) < 2, width);
  };
  const focused = selector => page.waitForFunction(s => document.activeElement?.matches(s), selector);
  for (const [name, scroller, note] of [['reader', '.note-scroll', '.note-footnote'], ['article', '.note-scroll', '.note-ends li']]) {
    await resize(1700);
    await page.locator('.file-tree__row[data-path="Note.md"]').click();
    const more = page.getByRole('button', { name: 'More pane actions' });
    if (await more.isVisible()) await more.click();
    await page.getByTestId('view-' + name).click();
    const view = page.getByTestId(name + '-view');
    await view.waitFor();
    const scroll = page.locator(scroller);

    // Contents moves the page and the focus, and says where you are.
    const current = text => page.waitForFunction(([s, t]) =>
      [...document.querySelectorAll(s + ' nav [aria-current="location"]')].some(el => el.checkVisibility() && el.textContent === t), ['[data-testid="' + name + '-view"]', text]);
    assert.ok(await view.locator('nav ol > li > button').count() >= 3);
    await view.locator('nav').first().getByRole('button', { name: 'Nested stop' }).press('Enter');
    await focused('h3');
    await current('Nested stop');
    await page.waitForFunction(s => {
      const top = document.querySelector(s).getBoundingClientRect().top;
      return Math.abs(document.activeElement.getBoundingClientRect().top - top) < 80;
    }, scroller);
    // A page that changes size mid-jump, as when a picture loads, still arrives.
    await scroll.evaluate(el => { el.scrollTop = 0; });
    await page.waitForFunction(() => ![...document.querySelectorAll('nav [aria-current]')].some(el => el.textContent === 'Nested stop'));
    await view.locator('nav').first().getByRole('button', { name: 'Nested stop' }).evaluate(el => {
      const paper = document.querySelector('.note-page');
      el.click();
      paper.style.minHeight = paper.offsetHeight + 40 + 'px';
    });
    await page.waitForFunction(s => {
      const top = document.querySelector(s).getBoundingClientRect().top;
      return Math.abs(document.activeElement.getBoundingClientRect().top - top) < 80;
    }, scroller);
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await current('Last');

    for (const width of [1700, 760]) {
      // A citation moves to its note, through a nested one, and back again.
      await resize(width);
      await scroll.evaluate(el => { el.scrollTop = 0; });
      const outer = view.getByRole('button', { name: 'Side note 1', exact: true }).first();
      await outer.press('Enter');
      await focused(note);
      assert.match(await page.evaluate(() => document.activeElement.textContent), /Note alpha/);
      await page.locator(note + ':focus').getByRole('button', { name: /^Side note \d$/ }).press('Enter');
      await page.waitForFunction(() => document.activeElement.textContent.includes('Inner note'));
      await page.keyboard.press('Escape');
      await page.waitForFunction(n => document.activeElement.matches('sup button') && document.activeElement.closest(n)?.textContent.includes('Note alpha'), note);
      await page.keyboard.press('Escape');
      await page.waitForFunction(n => document.activeElement.matches('sup button') && !document.activeElement.closest(n), note);
      if (name === 'article') {
        await outer.press('Enter');
        await view.getByRole('button', { name: 'Back from side note 1' }).click();
        await focused('p sup button');
      }
    }
    if (name === 'article') {
      const [cite, item] = await view.locator('.note-ends li').first().evaluate(li => [li.querySelector('sup'), li].map(el => el.getBoundingClientRect().height));
      assert.ok(item < 2.5 * cite, 'A nested citation stays in its line');
    }
    for (const width of [1100, 760, 420]) {
      await resize(width);
      assert.equal(await scroll.evaluate(el => el.scrollWidth - el.clientWidth), 0, name + ' stays inside a ' + width + 'px window');
    }

    // All parts of the reading surface stay read-only.
    assert.equal(await view.locator('.note-add-zone, figure .note-remove, .note-footnote .note-remove').count(), 0);
    assert.equal(await view.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
    await resize(1700);
    for (const text of ['Title one', 'Title two', 'Callout title', 'Callout body text.', 'Upperlakestation',
      'Note beta.', 'A short trip', 'Cover caption', ...(name === 'article' ? ['North'] : [])]) {
      await view.getByText(text).filter({ visible: true }).first().dblclick();
      assert.equal(await page.locator('.cm-content').count(), 0, name + ' stays read-only on ' + text);
      await page.keyboard.press('Escape');
    }
    console.log('OK  ' + name + ' contents, citations, read-only content and narrow panes');
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
