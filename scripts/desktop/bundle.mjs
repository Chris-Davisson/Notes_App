import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Isolated workspace fixtures, with every clipboard write intercepted in the Electron main process. */
export async function testBundle({ app, page, alpha, open, by, autosave, eventually }) {
  const source = 'BundleSource.md';
  const disk = '[Original](./BundleA.md)';
  const draft = '[Current](./BundleB.md) Café 📝 sample-internal-code';
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const preview = by('bundle-preview');
  const linked = by('bundle-file').and(page.locator('[data-path="BundleB.md"]'));
  const show = async () => {
    await page.keyboard.press(mod + '+Shift+p');
    const command = by('palette-commands').getByRole('textbox');
    await command.fill('Copy Context Bundle');
    await command.press('Enter');
    await preview.waitFor();
  };
  const checkSize = async (text) => {
    const bytes = Buffer.byteLength(text, 'utf8');
    const formatted = await page.evaluate((n) => n.toLocaleString(), bytes);
    assert.ok((await by('bundle-summary').innerText()).includes(formatted + ' bytes'));
  };

  const clipboardStub = await app.evaluateHandle(({ clipboard }) => {
    const original = clipboard.writeText;
    const writes = [];
    let failOnce = true;
    const intercept = (text) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Simulated clipboard failure');
      }
      writes.push(text);
    };
    clipboard.writeText = intercept;
    if (clipboard.writeText !== intercept) throw new Error('Cannot safely stub the clipboard');
    return { writes, restore: () => { clipboard.writeText = original; } };
  });
  const writes = () => clipboardStub.evaluate((stub) => stub.writes);
  try {
    await writeFile(join(alpha, 'BundleA.md'), 'Previous linked material');
    const windowsText = 'Current linked material\r\nConfidential notes\r\n';
    await writeFile(join(alpha, 'BundleB.md'), windowsText);
    await writeFile(join(alpha, source), disk);
    await open(source);
    const editor = page.locator('[data-testid="pane-ready"][data-path="BundleSource.md"] .cm-content');
    await editor.waitFor();
    await autosave(false);
    await by('manual-save-badge').waitFor();

    // Wait for the file watcher and reference index to agree before editing.
    await eventually(async () => {
      const refs = await page.evaluate((path) => window.notesApi.invoke('refs:outgoing', path), source);
      assert.ok(refs.some((ref) => ref.target === 'BundleA.md' && ref.status === 'ok'));
    });
    await editor.focus();
    await page.keyboard.press(mod + '+a');
    await page.keyboard.insertText(draft);
    await by('pane-save').waitFor();
    await show();
    const originalPreview = await preview.inputValue();
    assert.ok(originalPreview.includes(draft));
    assert.match(originalPreview, /Current linked material/);
    assert.doesNotMatch(originalPreview, /BundleA\.md|Previous linked material/);
    assert.match(originalPreview, /unsaved="true"/);
    await checkSize(originalPreview);
    if (process.env.NOTES_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.NOTES_TEST_SCREENSHOTS, 'bundle.png') });

    await by('bundle-neighbours').uncheck();
    await eventually(async () => assert.doesNotMatch(await preview.inputValue(), /Current linked material/));
    await by('bundle-neighbours').check();
    await eventually(async () => assert.match(await preview.inputValue(), /Current linked material/));
    await linked.uncheck();
    await eventually(async () => assert.doesNotMatch(await preview.inputValue(), /Current linked material/));
    assert.ok((await preview.inputValue()).includes(draft), 'Exclusion must leave literal Markdown untouched');
    await preview.fill('Edited preview only');
    await linked.click();
    await by('bundle-rebuild').waitFor();
    await page.keyboard.press('Escape');
    await by('bundle-rebuild').waitFor({ state: 'hidden' });
    assert.equal(await preview.inputValue(), 'Edited preview only');
    assert.equal(await linked.isChecked(), false);
    await linked.click();
    await by('bundle-rebuild').click();
    await eventually(async () => assert.match(await preview.inputValue(), /Current linked material/));
    assert.deepEqual(await writes(), []);

    const before = await preview.inputValue();
    await preview.evaluate((el) => {
      const marker = 'sample-internal-code';
      const offset = el.value.indexOf(marker);
      if (offset < 0) throw new Error('Missing fixture value');
      el.focus();
      el.setSelectionRange(offset, offset + marker.length);
    });
    await by('bundle-redact').click();
    const redacted = before.replace('sample-internal-code', '[redacted]');
    assert.equal(await preview.inputValue(), redacted);
    await checkSize(redacted);
    await by('bundle-copy').click();
    await by('bundle-error').waitFor();
    assert.equal(await preview.inputValue(), redacted);
    assert.deepEqual(await writes(), []);
    await by('bundle-copy').click();
    await by('bundle-prompt').waitFor({ state: 'hidden' });
    assert.deepEqual(await writes(), [redacted]);
    await show();
    const untouched = await preview.inputValue();
    assert.ok(untouched.includes('Current linked material\nConfidential notes'));
    await checkSize(untouched);
    await by('bundle-copy').click();
    await by('bundle-prompt').waitFor({ state: 'hidden' });
    assert.deepEqual(await writes(), [redacted, untouched]);
    assert.equal(await readFile(join(alpha, 'BundleB.md'), 'utf8'), windowsText);
    assert.equal(await readFile(join(alpha, source), 'utf8'), disk);
    await autosave(true);
    await eventually(async () => assert.equal(await readFile(join(alpha, source), 'utf8'), draft));
    console.log('OK  Bundle follows unsaved links, respects exclusions, confirms discarding edits and retries the exact redacted copy');
  } finally {
    await clipboardStub.evaluate((stub) => stub.restore());
    await clipboardStub.dispose();
  }
}
