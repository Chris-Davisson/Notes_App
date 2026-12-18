import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const codeSamples = {
  'Test.json': '{"count":42,"items":[true,false]}',
  'Test.js': 'function getCount(){return 42;}',
  'Test.css': 'body{padding:42px;}',
};

export async function checkCodeEditors(page, workspace) {
  const disk = (file) => readFile(join(workspace, file), 'utf8');
  for (const [file, sample] of Object.entries(codeSamples)) {
    await page.locator('.file-tree__row[data-path="' + file + '"]').click();
    const lines = page.locator('[data-testid="pane-ready"][data-path="' + file + '"] .monaco-editor .view-lines');
    await lines.locator('.view-line').nth(2).waitFor();
    await page.waitForFunction((el) =>
      new Set(Array.from(el.querySelectorAll('span[class^="mtk"]'), (token) => getComputedStyle(token).color)).size >= 3,
    await lines.elementHandle());
    await delay(600);
    assert.equal(await disk(file), sample, 'opening formatted code must not write to disk');
    assert.ok(await page.getByTestId('file-tree').getByRole('tree').evaluate((tree) => tree === document.activeElement));
    await page.keyboard.press('Tab');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    const edited = sample.replace('42', '84');
    await page.keyboard.insertText(edited);
    const deadline = Date.now() + 8000;
    while (await disk(file) !== edited && Date.now() < deadline) await delay(50);
    assert.equal(await disk(file), edited);
  }
  console.log('OK  JSON, JavaScript and CSS open formatted, highlighted and editable without implicit saves');
}
