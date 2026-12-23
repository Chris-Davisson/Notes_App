import { chooseView } from './pane-actions.mjs';
import assert from 'node:assert/strict';

export async function checkMarkdownTabs(page) {
  const row = name => page.locator('.file-tree__row[data-path="' + name + '"]');
  const tab = name => page.locator('.pane.is-active .pane__tab').filter({ hasText: name });
  const note = name => page.locator('.pane.is-active [data-path="' + name + '"] .cm-content');
  const undo = page.locator('.pane.is-active [data-testid="pane-undo"]');
  const redo = page.locator('.pane.is-active [data-testid="pane-redo"]');
  const bothShow = text => page.waitForFunction(expected => {
    const notes = document.querySelectorAll('.pane .cm-content');
    return notes.length === 2 && [...notes].every(el => el.innerText === expected);
  }, text);
  const a = 'Sample.md';
  const b = 'Watcher.md';
  await row(a).click();
  await note(a).waitFor();
  await row(b).dblclick();
  await note(b).waitFor();
  await tab(a).click();
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await page.getByTestId('manual-save-badge').waitFor();
  await chooseView(page, 'code');
  const lines = page.getByTestId('code-view').locator('.view-line');
  await lines.first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('test');
  const save = page.getByTestId('pane-save');
  await save.click();
  await save.waitFor({ state: 'detached' });
  await tab(b).click();
  await note(b).waitFor();
  await page.getByTestId('view-article').click();
  const article = page.getByTestId('article-view');
  await article.waitFor();
  await tab(a).click();
  await lines.nth(1).waitFor();
  assert.equal(await lines.nth(1).textContent(), 'test');
  assert.ok(await undo.isEnabled(), 'Saved Text view edit should survive an Article tab switch');
  await undo.click();
  await save.waitFor();
  assert.doesNotMatch(await page.getByTestId('code-view').innerText(), /test/);
  await tab(b).click();
  await article.waitFor();
  await tab(a).click();
  await lines.first().waitFor();
  assert.ok(await redo.isEnabled(), 'Text view redo should survive another switch');
  await page.keyboard.press('Meta+Shift+z');
  await lines.nth(1).filter({ hasText: 'test' }).waitFor();
  // Oversized undo in a mounted model. Shrinking the limit must keep the
  // current unsaved text and allow the next edit to start a new stack.
  await page.keyboard.press('Meta+a');
  // Monaco processes keyboard input one character at a time. Use the paste
  // event for one edit without touching the machine's clipboard.
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'large edit\n' + 'abcde '.repeat(90000));
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.keyboard.press('Meta+ArrowUp');
  await lines.first().filter({ hasText: 'large edit' }).waitFor();
  assert.ok(await undo.isEnabled());
  const setBudget = editorMiB => page.evaluate(editorMiB => window.notesApi.invoke('settings:set', {
    historyLimits: { editorMiB, versionsMiB: 1024, operationsMiB: 64, trashMiB: 128, reviewPaths: 250 },
  }), editorMiB);
  await setBudget(1);
  await page.waitForFunction(() => document.querySelector('.pane.is-active [data-testid="pane-undo"]')?.disabled);
  assert.equal((await lines.first().textContent()).replaceAll('\u00a0', ' '), 'large edit');
  assert.ok(await save.isVisible());
  await setBudget(128);
  await lines.first().click();
  await page.keyboard.press('Meta+ArrowLeft');
  await page.keyboard.type('X');
  await lines.first().filter({ hasText: 'Xlarge edit' }).waitFor();
  await undo.click();
  await lines.first().filter({ hasText: /^large\sedit$/ }).waitFor();
  await lines.first().click();
  console.log('OK  Lowering the active Text undo budget preserves the draft and subsequent undo');
  await page.keyboard.press('Meta+a');
  await page.keyboard.insertText('Sample');
  await save.click();
  await save.waitFor({ state: 'detached' });
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: true }));
  await page.getByTestId('view-markdown').click();
  await tab(b).click();
  await article.waitFor();
  await page.getByTestId('view-markdown').click();
  await note(b).waitFor();
  await tab(a).click();
  console.log('OK  Manual Save, Text view undo and redo across Article tab switches');
  await note(a).click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.type('Edited note');
  await tab(b).click();
  await note(b).waitFor();
  await tab(a).click();
  await note(a).waitFor();
  assert.ok(await undo.isEnabled(), 'Undo available after tab switch');
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(() => document.querySelector('.pane.is-active .cm-content')?.innerText === 'Sample');
  await tab(b).click();
  await note(b).waitFor();
  await tab(a).click();
  await note(a).waitFor();
  await redo.click();
  assert.equal(await note(a).innerText(), 'Edited note');
  console.log('OK  Markdown tab undo and redo');
  // Text view still has a saved model for "Sample". The Markdown edit
  // changed its content, so bringing Text back must discard that stack.
  await chooseView(page, 'code');
  await lines.first().waitFor();
  assert.equal(await undo.isEnabled(), false, 'Stale Text undo must not overwrite a Markdown edit');
  assert.equal(await redo.isEnabled(), false);
  await page.getByTestId('view-markdown').click();
  await note(a).waitFor();
  assert.equal(await note(a).innerText(), 'Edited note');
  await page.keyboard.press('Meta+Backslash');
  await page.locator('.pane').nth(1).locator('.cm-content').waitFor();
  assert.ok(await undo.isEnabled(), 'Undo available in a second pane on the same note');
  await undo.click();
  await bothShow('Sample');
  await page.locator('.pane').first().getByTestId('pane-redo').click();
  await bothShow('Edited note');
  await page.locator('.pane').nth(1).locator('.cm-content').click();
  await row(b).click();
  await note(b).waitFor();
  await page.locator('.pane').first().locator('.cm-content').click();
  await undo.click();
  assert.equal(await note(a).innerText(), 'Sample');
  console.log('OK  Markdown split pane undo');
  assert.equal(await page.locator('.pane').nth(1).locator('.cm-content').innerText(), 'Created externally');
  await page.locator('.pane').nth(1).locator('.pane__tab-close').click();
  await page.locator('.pane').nth(1).waitFor({ state: 'detached' });
  await tab(a).locator('.pane__tab-close').click();
  await tab(b).locator('.pane__tab-close').click();
  await page.getByTestId('start-pane').waitFor();
}
