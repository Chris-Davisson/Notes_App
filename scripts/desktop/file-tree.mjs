import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Exercise native keys and the toolbar against the same editor and workspace histories. */
export async function testFileTree({ app, page, workspace, saved }) {
  const tree = page.getByTestId('file-tree').getByRole('tree');
  const row = (path) => tree.locator(`[role="treeitem"][data-path="${path}"]`);
  const editor = page.getByTestId('md-content');
  const press = (key) => page.keyboard.press(key);
  const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';
  const redo = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y';
  const checkFocus = async () => assert.ok(await tree.evaluate((el) => el === document.activeElement), 'Tree must keep keyboard focus');
  const preview = async (path) => {
    await page.locator(`[data-testid="pane-ready"][data-ready="true"][data-path="${path}"] .cm-content`).waitFor();
    assert.equal(await row(path).getAttribute('aria-selected'), 'true');
    await checkFocus();
  };
  const a = 'Browse/A.md';
  const b = 'Browse/B.md';
  const renamed = 'Browse/Changed.md';
  const moved = 'Browse/Archive/B.md';
  const checkFile = async (present, absent) => {
    if (present) {
      await row(present).waitFor();
      assert.equal(await readFile(join(workspace, present), 'utf8'), 'Keep this\r\n');
    }
    if (absent) {
      await row(absent).waitFor({ state: 'detached' });
      await assert.rejects(readFile(join(workspace, absent)), { code: 'ENOENT' });
    }
    await checkFocus();
    assert.equal(await editor.innerText(), 'Editor text');
  };

  await row('Browse').click();
  await row(a).waitFor();
  await press('ArrowLeft');
  await row(a).waitFor({ state: 'detached' });
  await press('ArrowRight');
  await row('Browse/Archive').click();
  await row(a).click();
  await preview(a);
  await press('ArrowDown');
  await preview(b);
  await press('ArrowUp');
  await preview(a);
  await press('Tab');
  await page.locator('[data-testid="md-content"]:focus').waitFor();
  await page.keyboard.insertText('Editor text');
  await row(b).click();
  await preview(b);
  await saved(a, 'Editor text');
  await row(a).click();
  await preview(a);
  assert.ok(await page.getByTestId('pane-undo').isEnabled(), 'Returning to an edited note should offer Undo before Tab');
  await press(undo);
  await saved(a, '');
  await row(b).click();
  await preview(b);
  await press('ArrowUp');
  await preview(a);
  await page.getByTestId('pane-redo').click();
  await saved(a, 'Editor text');

  // Keep a real text edit available throughout, so a shortcut sent to the wrong stack is observable.
  await row(b).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Rename/ }).click();
  const input = row(b).getByRole('textbox');
  await input.fill('Changed.md');
  await input.press('Enter');
  await checkFile(renamed, b);
  await press(undo);
  await checkFile(b, renamed);
  await press(redo);
  await checkFile(renamed, b);
  await page.getByTestId('pane-undo').click();
  await checkFile(b, renamed);

  await row(b).dragTo(row('Browse/Archive'));
  await checkFile(moved, b);
  await press(undo);
  await checkFile(b, moved);

  // On macOS, verify the real native Edit -> Undo / Redo menu items route to tree vs editor vs inline input.
  if (process.platform === 'darwin') {
    const clickEditMenu = (label) => app.evaluate(({ Menu }, name) => {
      const edit = Menu.getApplicationMenu()?.items.find((item) => item.label === 'Edit');
      const target = edit?.submenu?.items.find((item) => item.label === name);
      if (!target) throw new Error('Missing Edit menu item: ' + name);
      target.click();
    }, label);
    await clickEditMenu('Redo');
    await checkFile(moved, b);
    await clickEditMenu('Undo');
    await checkFile(b, moved);
  }

  // Keep both the initial deletion and its redo out of the user's desktop Trash.
  const restoreTrash = await app.evaluateHandle(({ app, shell }, fixture) => {
    const original = shell.trashItem;
    let sequence = 0;
    const intercept = async (path) => {
      if (path !== fixture) throw new Error('Unexpected deletion: ' + path);
      await process.getBuiltinModule('fs').promises.rename(path, app.getPath('userData') + '/trash-' + sequence++);
    };
    shell.trashItem = intercept;
    if (shell.trashItem !== intercept) throw new Error('Cannot safely stub Trash');
    return () => { shell.trashItem = original; };
  }, join(workspace, b));
  try {
    await row(b).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Move to Trash/ }).click();
    await checkFile(null, b);
    await press(undo);
    await checkFile(b);
    // Selection follows the restored row once the tree has redrawn.
    await tree.locator(`[role="treeitem"][data-path="${b}"][aria-selected="true"]`).waitFor();
    await press(redo);
    await checkFile(null, b);
    await press(undo);
    await checkFile(b);
    await press('Tab');
    await page.locator('[data-testid="md-content"]:focus').waitFor();
    await press(undo);
    await saved(a, '');

    // Deleting the open file can close the last editor. Undo must still reach the tree.
    await row(b).click();
    await preview(b);
    await press('Delete');
    await row(b).waitFor({ state: 'detached' });
    await editor.waitFor({ state: 'detached' });
    await checkFocus();
    await press(undo);
    await row(b).waitFor();
    assert.equal(await readFile(join(workspace, b), 'utf8'), 'Keep this\r\n');
  } finally {
    await restoreTrash.evaluate((restore) => restore());
    await restoreTrash.dispose();
  }
  await row('Browse').click();
  console.log('OK  Tree previews, Tab to edit, and separate undo for renames, moves, Trash and text');
}
