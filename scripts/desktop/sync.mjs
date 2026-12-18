/** Check the packaged renderer, IPC and Electron's TLS implementation against disposable folders. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import 'tsx/esm';

const { answerProbes } = await import('../../src/main/sync/discovery.ts');
const { listen, newKey } = await import('../../src/main/sync/network.ts');
const { cloudWriter, diskFolder } = await import('../../src/main/sync/folder.ts');
const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-sync-'));
const profile = join(root, 'Profile');
const workspace = join(root, 'Notes');
const main = join(root, 'Main');
const cloud = join(root, 'Cloud');
let app, server, responder;
try {
  for (const folder of [profile, workspace, main, cloud]) await mkdir(folder);
  await writeFile(join(workspace, 'Mine.md'), 'Local note');
  await writeFile(join(main, 'Main.md'), 'Sent by the main computer');
  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    dialog.showMessageBox = async () => ({ response: 1 });
  }, cloud);
  await page.getByTestId('start-pane').waitFor();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await page.getByTestId('settings-tab-sync').click();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Create cloud copy…').click();
  await button('Sync now').waitFor();
  const copy = join(cloud, 'Notes');
  assert.equal(await readFile(join(copy, 'Mine.md'), 'utf8'), 'Local note');
  await writeFile(join(copy, 'Cloud.md'), 'From the cloud folder');
  await button('Sync now').click();
  await page.locator('.file-tree__row[data-path="Cloud.md"]').waitFor();
  assert.equal(await readFile(join(workspace, 'Cloud.md'), 'utf8'), 'From the cloud folder');
  await button('Disconnect').click();
  const disk = diskFolder(main, cloudWriter(main, unlink), async () => {});
  const key = newKey();
  server = await listen(disk, '127.0.0.1', 0, key, () => {}, 'Work Notes');
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, workspace);
  await page.getByLabel('Pairing code', { exact: true }).fill(server.code);
  await button('Clone from network…').click();
  await page.locator('.file-tree__row[data-path="Main.md"]').waitFor();
  const cloned = join(workspace, 'Work Notes');
  await page.getByTestId('sync-now').waitFor();
  await assert.rejects(readFile(join(main, 'Mine.md')), { code: 'ENOENT' });
  assert.equal(await readFile(join(workspace, 'Mine.md'), 'utf8'), 'Local note');
  assert.equal(await readFile(join(cloned, 'Main.md'), 'utf8'), 'Sent by the main computer');
  // Move the service after cloning. Only a paired discovery response reveals its new port.
  const initial = server;
  server = await listen(disk, '127.0.0.1', 0, key, () => {}, 'Work Notes');
  await initial.close();
  responder = await answerProbes('127.0.0.1', server.port, key);
  assert.ok(responder);
  await writeFile(join(cloned, 'New.md'), 'Manual sync');
  await writeFile(join(main, 'Return.md'), 'Manual pull');
  const transfer = async (label, summary) => {
    const action = page.getByTestId('sync-now');
    await action.click();
    await page.getByRole('group', { name: 'Transfer changes' }).getByRole('button', { name: label }).click();
    await page.getByText(summary, { exact: true }).waitFor();
  };
  await transfer('Pull from main', 'Pulled 1 from main.');
  await page.locator('.file-tree__row[data-path="Return.md"]').waitFor();
  await assert.rejects(readFile(join(main, 'New.md')), { code: 'ENOENT' });
  await writeFile(join(main, 'Later.md'), 'Wait until the next pull');
  responder.close();
  responder = undefined;
  await transfer('Push to main', 'Pushed 1 to main.');
  await assert.rejects(readFile(join(cloned, 'Later.md')), { code: 'ENOENT' });
  assert.equal(await readFile(join(main, 'New.md'), 'utf8'), 'Manual sync');
  await transfer('Sync both ways', 'Synced · 0 sent · 1 received');
  await page.locator('.file-tree__row[data-path="Later.md"]').waitFor();
  await page.locator('.file-tree__row[data-path="Main.md"]').click();
  await page.getByTestId('nearby').click();
  await button('Enable Nearby').waitFor();
  await page.getByRole('dialog', { name: 'Nearby' }).getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-tab-sync').click();
  await button('Push to main').waitFor();
  await button('Pull from main').waitFor();
  await button('Disconnect').click();
  await button('Clone from network…').waitFor();
  console.log('OK  Cloud copy, tree updates, paired discovery, pull, push, two-way TLS transfer and disconnect');
} catch (error) {
  if (app) console.error(await (await app.firstWindow()).locator('body').innerText());
  throw error;
} finally {
  responder?.close();
  await server?.close();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
