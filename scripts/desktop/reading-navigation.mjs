import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

/** Contents, citations, source jumps and narrow panes, the same way in Reader and Wiki. */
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
  for (const [name, scroller, note] of [['reader', '.reader-scroll', '.reader-footnote'], ['article', '.article', '.article__references li']]) {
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
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await current('Last');

    for (const width of [1700, 760]) {
      // A citation moves to its note, through a nested one, and back again.
      await resize(width);
      await scroll.evaluate(el => { el.scrollTop = 0; });
      const outer = view.getByRole('button', { name: 'Footnote 1', exact: true }).first();
      await outer.press('Enter');
      await focused(note);
      assert.match(await page.evaluate(() => document.activeElement.textContent), /Note alpha/);
      await page.locator(note + ':focus').getByRole('button', { name: /^Footnote \d$/ }).press('Enter');
      await page.waitForFunction(() => document.activeElement.textContent.includes('Inner note'));
      await page.keyboard.press('Escape');
      await page.waitForFunction(n => document.activeElement.matches('sup button') && document.activeElement.closest(n)?.textContent.includes('Note alpha'), note);
      await page.keyboard.press('Escape');
      await page.waitForFunction(n => document.activeElement.matches('sup button') && !document.activeElement.closest(n), note);
      if (name === 'article') {
        await outer.press('Enter');
        await view.getByRole('button', { name: 'Back from footnote 1' }).click();
        await focused('p sup button');
      }
    }
    if (name === 'article') {
      const [cite, item] = await view.locator('.article__references li').first().evaluate(li => [li.querySelector('sup'), li].map(el => el.getBoundingClientRect().height));
      assert.ok(item < 2.5 * cite, 'A nested citation stays in its line');
    }
    for (const width of [1100, 760, 420]) {
      await resize(width);
      assert.equal(await scroll.evaluate(el => el.scrollWidth - el.clientWidth), 0, name + ' stays inside a ' + width + 'px window');
    }

    if (name === 'reader') {
      // One shortcut reaches the paragraph being read. Arrows move, Escape returns.
      const press = () => page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+m' : 'Control+Alt+m');
      const plus = '.reader-add-zone button';
      const beside = text => page.waitForFunction(([s, t]) => document.activeElement?.matches(s) &&
        getComputedStyle(document.activeElement).opacity === '1' &&
        document.activeElement.closest('.reader-anchor').textContent.includes(t), [plus, text]);
      assert.deepEqual(await view.locator(plus).evaluateAll(all => [...new Set(all.map(el => el.tabIndex))]), [-1]);
      for (const width of [1700, 420]) {
        await resize(width);
        await scroll.evaluate(el => { el.scrollTop = 0; el.focus(); });
        await press();
        await beside('Opening words');
        assert.match(await page.evaluate(() => document.getElementById(document.activeElement.getAttribute('aria-describedby')).textContent), /^Opening words/);
        await page.keyboard.press('ArrowDown');
        await beside('The light shifted');
        await page.keyboard.press('ArrowUp');
        await beside('Opening words');
        await page.keyboard.press('Escape');
        await focused('.reader-scroll');
        const cite = view.getByRole('button', { name: 'Footnote 2', exact: true }).first();
        await cite.focus();
        await press();
        await beside('Second');
        // The last paragraph never reaches the top of the page.
        for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
        await beside('The end.');
        await page.keyboard.press('ArrowDown');
        await beside('The end.');
        await page.keyboard.press('Enter');
        await view.getByRole('dialog', { name: 'Add to margin' }).waitFor();
        await page.keyboard.press('Escape');
        await beside('The end.');
        await page.keyboard.press('Enter');
        await view.getByLabel('Side note', { exact: true }).fill('From the keyboard');
        await view.getByRole('button', { name: 'Add', exact: true }).press('Enter');
        // The citation it started from is off screen, so the page stays here.
        await focused('.reader-scroll');
        assert.equal(await view.getByText('From the keyboard').count(), 1);
        assert.equal(await scroll.evaluate(el => el.scrollWidth - el.clientWidth), 0);
        const undo = () => page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
        await undo();
        await view.getByText('From the keyboard').waitFor({ state: 'detached' });

        // Escape scrolls back to the citation. Adding beside it returns there too.
        const back = () => page.waitForFunction(() => {
          const el = document.activeElement;
          const box = el.getBoundingClientRect();
          const around = el.closest('.reader-scroll').getBoundingClientRect();
          return el.getAttribute('aria-label') === 'Footnote 2' && box.top >= around.top && box.bottom <= around.bottom;
        });
        await cite.focus();
        await press();
        await beside('Second');
        if (process.env.READER_SHOTS) await page.screenshot({ path: join(process.env.READER_SHOTS, 'margin-key-' + width + '.png') });
        for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
        await beside('The end.');
        await page.keyboard.press('Escape');
        await back();
        await press();
        await page.keyboard.press('Enter');
        await view.getByLabel('Side note', { exact: true }).fill('Beside the citation');
        await view.getByRole('button', { name: 'Add', exact: true }).press('Enter');
        await back();
        await undo();
        await view.getByText('Beside the citation').waitFor({ state: 'detached' });

        // An import finishes later. Focus still returns, so Undo reaches this note.
        await cite.focus();
        await press();
        await page.keyboard.press('Enter');
        await view.getByRole('button', { name: 'Image', exact: true }).click();
        await view.getByLabel('Or import an image').setInputFiles({ name: 'late-' + width + '.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
        await view.getByLabel('Image caption').fill('Late picture');
        await view.getByRole('button', { name: 'Add', exact: true }).press('Enter');
        await view.locator('figcaption', { hasText: 'Late picture' }).waitFor();
        assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest('.reader-scroll'))), 'Focus stays in the note');
        await undo();
        await view.locator('figcaption', { hasText: 'Late picture' }).waitFor({ state: 'detached' });
      }
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+p' : 'Control+Shift+p');
      await page.keyboard.type('Add to Margin');
      await page.getByTestId('palette-commands').getByText('Reader: Add to Margin').waitFor();
      await page.keyboard.press('Enter');
      await focused(plus);
      await page.keyboard.press('Escape');

      // Settings lists the shortcut with no Reader open, and a new one takes effect.
      const row = page.locator('.settings__keymap-row').filter({ hasText: 'Reader: Add to Margin' });
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
      await view.waitFor({ state: 'detached' });
      await page.getByTestId('settings-tab-general').click();
      await row.getByRole('button', { name: 'Rebind' }).click();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+j' : 'Control+Alt+j');
      await row.getByRole('button', { name: 'Reset' }).waitFor();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w');
      await scroll.focus();
      await press();
      await focused('.reader-scroll');
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+j' : 'Control+Alt+j');
      await focused(plus);
      await page.keyboard.press('Escape');
    }

    // Double-click opens the Markdown behind the exact part.
    await resize(1700);
    for (const [text, line] of [
      ['Title one', '![Alt one]'], ['Title two', '![Alt two]'], ['Callout title', '> [!note]'], ['Callout body text.', '> Callout body'],
      ['Upperlakestation', '| Station'], ['Note beta.', '[^b]:'], ['A short trip', 'summary:'], ['Cover caption', 'cover:'],
      ...(name === 'article' ? [['North', 'place:']] : []),
    ]) {
      await view.getByText(text).filter({ visible: true }).first().dblclick();
      await page.getByTestId('reading-editor').locator('.cm-content').waitFor();
      await page.waitForFunction(t => {
        const node = window.getSelection()?.anchorNode;
        return (node instanceof Element ? node : node?.parentElement)?.closest('.cm-line')?.textContent.startsWith(t);
      }, line).catch(() => assert.fail(name + ' opens ' + text + ' at ' + line));
      await page.getByTestId('reading-tools').getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByTestId('reading-editor').waitFor({ state: 'detached' });
    }
    console.log('OK  ' + name + ' contents, citations, source jumps and narrow panes');
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
