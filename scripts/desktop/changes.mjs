import assert from 'node:assert/strict';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Exercise actual watcher events and File History in the disposable Alpha workspace. */
export async function testChanges({ page, alpha, by, eventually }) {
  const edited = 'Review-edit.md';
  const removed = 'Review-delete.md';
  const dialog = by('external-changes-dialog');
  const show = async () => {
    await by('external-changes').click();
    await dialog.waitFor();
  };
  const row = (path) => page.locator(`[data-testid="external-change"][data-path="${path}"]`);
  const mark = (path) => row(path).getByTestId('external-change-reviewed');
  const waitForVersion = (path, expected) => eventually(async () => {
    const text = await page.evaluate(async (file) => {
      const [latest] = await window.notesApi.invoke('history:list', file);
      return latest && window.notesApi.invoke('history:readBlob', latest.hash);
    }, path);
    assert.equal(text, expected);
  });

  // Wait for each first version before updating. Native watchers can coalesce fast writes.
  await Promise.all([
    writeFile(join(alpha, edited), 'BeforeReview', { flag: 'wx' }),
    writeFile(join(alpha, removed), 'BeforeDeletion', { flag: 'wx' }),
  ]);
  await Promise.all([waitForVersion(edited, 'BeforeReview'), waitForVersion(removed, 'BeforeDeletion')]);
  await show();
  await dialog.locator('section').filter({ has: row(edited) }).filter({ has: row(removed) }).waitFor();
  const count = async () => Number.parseInt(await dialog.getByRole('status').innerText(), 10);
  const before = await count();
  assert.ok(before >= 2);
  await mark(edited).click();
  await eventually(async () => assert.equal(await count(), before - 1));
  assert.equal(await mark(edited).getAttribute('aria-pressed'), 'true');
  assert.equal(await mark(removed).getAttribute('aria-pressed'), 'false');

  await Promise.all([writeFile(join(alpha, edited), 'AfterReview'), unlink(join(alpha, removed))]);
  await waitForVersion(edited, 'AfterReview');
  await eventually(async () => {
    assert.equal(await mark(edited).getAttribute('aria-pressed'), 'false');
    assert.equal(await row(removed).getAttribute('data-kind'), 'delete');
  });
  assert.equal(await row(removed).getByTestId('external-change-open').count(), 0);
  if (process.env.NOTES_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.NOTES_TEST_SCREENSHOTS, 'external-changes.png') });

  await row(edited).getByTestId('external-change-open').click();
  await page.locator(`[data-testid="pane-ready"][data-path="${edited}"] .cm-content`).filter({ hasText: 'AfterReview' }).waitFor();
  await show();
  await row(edited).getByTestId('external-change-history').click();
  // In narrow panes Monaco renders deleted text in a view zone above the edited line.
  const diff = by('history-view').locator('.history-view__diff');
  await eventually(async () => {
    const lines = (await diff.allTextContents()).join(' ');
    assert.match(lines, /BeforeReview/);
    assert.match(lines, /AfterReview/);
  });
  await show();
  assert.equal(await mark(edited).getAttribute('aria-pressed'), 'true');
  await row(removed).getByTestId('external-change-history').click();
  await page.locator('[data-testid="history-entry"][data-source="delete"][aria-pressed="true"]').waitFor();
  await eventually(async () => assert.match((await diff.allTextContents()).join(' '), /BeforeDeletion/));
  await by('history-view').getByRole('button', { name: 'Restore', exact: true }).waitFor();
  assert.equal(await readFile(join(alpha, edited), 'utf8'), 'AfterReview');
  await assert.rejects(readFile(join(alpha, removed)), { code: 'ENOENT' });
  await show();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  console.log('OK  External batches, per-file review, new edits, compare and deleted-file history without writes');
}
