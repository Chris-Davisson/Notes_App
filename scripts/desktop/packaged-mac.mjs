/** Smoke-test a local Mac build, including its unpacked native dependencies. */
import { checkCodeEditors, codeSamples } from './code-editors.mjs';
import { checkMarkdownTabs } from './markdown-tabs.mjs';
import { checkInspection } from './inspect-check.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

assert.equal(process.platform, 'darwin', 'This check requires macOS.');
const bundle = resolve(process.argv[2] ?? 'release/mac-arm64/Notes App.app');
const verify = () => execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
verify();
const testTerminal = !JSON.parse(await readFile('config/behavior.json', 'utf8')).terminalShell;
const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-packaged-'));
const profile = join(root, 'profile');
const workspace = join(root, 'Workspace');
const launch = async () => electron.launch({
  executablePath: join(bundle, 'Contents/MacOS/Notes App'),
  args: ['--user-data-dir=' + profile, '--bench-workspace', workspace],
  cwd: root,
  env: { ...process.env, NODE_ENV: 'production', HOME: root, CFFIXED_USER_HOME: root, SHELL: '/usr/bin/true' },
});

let app;
try {
  await Promise.all([mkdir(profile), mkdir(workspace)]);
  for (const [file, sample] of Object.entries(codeSamples)) await writeFile(join(workspace, file), sample);
  await writeFile(join(workspace, 'Sample.md'), 'Sample');
  app = await launch();
  const checkProfile = async () => {
    const info = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, userData: app.getPath('userData') }));
    assert.equal(info.packaged, true);
    assert.equal(await realpath(info.userData), profile);
  };
  await checkProfile();
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const by = (id) => page.getByTestId(id);
  await by('start-pane').waitFor();
  // A packaged first run: Calm, in Notebook, and no self-editing anywhere.
  const first = await page.evaluate(() => window.notesApi.invoke('settings:get'));
  assert.equal(first.interfacePreset, 'calm');
  assert.equal(first.shellMode, 'notebook');
  assert.equal((await page.evaluate(() => window.notesApi.invoke('app:selfStatus'))).available, false);
  await by('shell-mode-toggle').waitFor();
  assert.equal(await by('nearby').count(), 0);
  console.log('OK  Packaged first run starts Calm in Notebook without self-editing');
  await checkInspection(page, workspace);
  console.log('OK  Packaged inspect worker reads SQLite and archives and stops a gzip bomb');
  // The rest drives the full interface.
  await page.evaluate(() => window.notesApi.invoke('settings:set', { interfacePreset: 'power', shellMode: 'workspace' }));
  await page.keyboard.press('Meta+Shift+p');
  await by('palette-commands').locator('input').fill('Self-Edit');
  await delay(300);
  assert.ok(!(await by('palette-commands').getByRole('option').allInnerTexts()).some((title) => title.includes('Self-Edit')));
  await page.keyboard.press('Escape');
  await by('palette-commands').waitFor({ state: 'hidden' });
  // Write after startup to prove the packaged watcher is alive.
  await writeFile(join(workspace, 'Watcher.md'), 'Created externally');
  await page.locator('.file-tree__row[data-path="Watcher.md"]').waitFor();
  await checkMarkdownTabs(page);
  if (testTerminal) {
    await by('new-terminal').click();
    await by('terminal-view').getByText('Exited with code 0', { exact: true }).waitFor();
    await page.keyboard.press('Meta+w');
    await by('terminal-view').waitFor({ state: 'detached' });
    console.log('OK  Packaged terminal helper starts and exits');
  }
  await checkCodeEditors(page, workspace);
  // The mode switch shows only with both modes offered (Settings → Display).
  await page.evaluate(() => window.notesApi.invoke('settings:set', { viewModes: 'both' }));
  await by('shell-mode-toggle').click();
  await by('binder-add-page').click();
  await by('notebook-page-title-input').fill('Meeting');
  await page.keyboard.press('Enter');
  const line = 'The first line survives a rename';
  await page.keyboard.type(line);
  const saved = async () => JSON.parse(await readFile(join(workspace, 'Meeting.page'), 'utf8')).nodes[0]?.text;
  const deadline = Date.now() + 10000;
  while (await saved().catch(() => null) !== line && Date.now() < deadline) await delay(50);
  assert.equal(await saved(), line);
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await by('manual-save-badge').waitFor();
  await page.keyboard.type(' plus draft');
  await by('pane-save').waitFor();
  await by('shell-mode-toggle').click();
  await by('view-code').click();
  await by('code-view').locator('.monaco-editor').waitFor();
  await by('view-page').click();
  await by('page-column-text').getByText(line + ' plus draft', { exact: true }).waitFor();
  await by('view-code').click();
  await by('code-view').locator('.monaco-editor').waitFor();
  console.log('OK  Packaged Page ↔ Code keeps the latest unsaved column');
  await app.close();
  app = await launch();
  await checkProfile();
  const reopened = await app.firstWindow();
  await reopened.getByTestId('draft-recovery').waitFor({ timeout: 10000 });
  await reopened.getByTestId('code-view').locator('.monaco-editor').waitFor({ timeout: 10000 });
  assert.equal(await saved(), line);
  const draft = await reopened.evaluate(async () => {
    const entries = await window.notesApi.invoke('history:list', 'Meeting.page');
    const entry = entries.find((item) => item.source === 'local-unsaved');
    return window.notesApi.invoke('history:readBlob', entry.hash);
  });
  assert.equal(JSON.parse(draft).nodes[0].text, line + ' plus draft');
  console.log('OK  Packaged watcher, immediate typing, restart and draft recovery');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
verify();
console.log('OK  Mac bundle signature remains valid after launch');
