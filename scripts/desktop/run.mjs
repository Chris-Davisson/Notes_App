import { checkCodeEditors, codeSamples } from './code-editors.mjs';
/** Exercise the shipping renderer and IPC against disposable workspaces only. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { testBundle } from './bundle.mjs';
import { testChanges } from './changes.mjs';
import { testTasks } from './tasks.mjs';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-desktop-'));
const profile = join(root, 'profile');
const alpha = join(root, 'Alpha');
const bravo = join(root, 'Bravo');
const board = '---\nkanban-plugin: board\n---\n\n## Backlog\n\nKeep this paragraph\n\n- [ ] Call the library #pilot\n- [ ] Print the list\n\n<!-- reminder to self -->\n\n## Doing\n\n- [ ] Train two volunteers\n';
const column = (id, x, text) => ({ id, type: 'text', x, y: 40, width: 340, height: 145, text });
const example = '    - [ ] an example in code\n\n- [ ] the real task';
const letter = String.raw`{\rtf1\ansi{\colortbl;\red255\green0\blue0;}\cf1 Keep this color\par}`;
const shapes = JSON.stringify({
  nodes: [{ ...column('shape', 40, ''), 'x-shape': 'rect' }, column('to', 500, 'Endpoint')],
  edges: [{ id: 'arrow', fromNode: 'shape', toNode: 'to' }],
});
const disk = (file) => readFile(join(alpha, file), 'utf8');

async function eventually(check) {
  const end = Date.now() + 8000;
  for (;;) {
    try { await check(); return; } catch (err) {
      if (Date.now() >= end) throw err;
      await delay(50);
    }
  }
}

// Exercise macOS node-pty without running a login shell or reading shell startup files.
const testPty = process.platform === 'darwin' && !JSON.parse(await readFile('config/behavior.json', 'utf8')).terminalShell;
const launch = () => electron.launch({
  args: ['scripts/desktop/isolated.cjs', '--bench-workspace', alpha],
  env: { ...process.env, ...(testPty ? { SHELL: '/usr/bin/true' } : {}), NOTES_TEST_PROFILE: profile, NOTES_TEST_FAILURES: '1', NODE_ENV: 'production' },
});

async function regression(app) {
  const page = await app.firstWindow();
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  const by = (name) => page.getByTestId(name);
  const open = (file) => page.locator('.file-tree__row[data-path="' + file + '"]').click();
  const ready = async () => {
    await page.locator('[data-testid="tree-ready"][data-ready="true"]').waitFor();
    await page.waitForFunction(() => !document.body.inert);
  };
  const select = async (destination) => {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: !path, filePaths: path ? [path] : [] });
    }, destination);
    await page.getByRole('button', { name: 'Open…', exact: true }).click();
    if (destination) {
      await page.getByText(destination === bravo ? 'Bravo' : 'Alpha', { exact: true }).first().waitFor();
      await ready();
    }
  };
  const history = () => page.evaluate(async () => {
    const entries = await window.notesApi.invoke('history:list', 'Plan.md');
    return Promise.all(entries.map(async (e) => [e.source, await window.notesApi.invoke('history:readBlob', e.hash)]));
  });
  const autosave = (autoSave) => page.evaluate((value) => window.notesApi.invoke('settings:set', { autoSave: value }), autoSave);

  try {
    await ready();
    await by('start-pane').waitFor();
    if (process.env.NOTES_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.NOTES_TEST_SCREENSHOTS, 'start.png') });
    await by('start-new-file').click();
    await by('new-file-name').fill('Agenda.md');
    await page.getByRole('alert').filter({ hasText: 'already in use' }).waitFor();
    await page.keyboard.press('Escape');
    await by('new-file-name').waitFor({ state: 'hidden' });
    const picker = page.getByRole('button', { name: 'Choose what to create' });
    await picker.click();
    await page.getByRole('button', { name: 'Markdown note', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await picker.evaluate((el) => el === document.activeElement));
    await by('workspace-search').click();
    await by('search-input').fill('"project plan"');
    await page.locator('.search-view__line mark').first().waitFor();
    assert.equal(await page.locator('.search-view__lineno').first().innerText(), '4');
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="pane-ready"][data-path="Agenda.md"] .cm-content').waitFor();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+n' : 'Control+Alt+n');
    const name = by('new-file-name');
    await name.waitFor();
    assert.ok(await name.evaluate((el) => document.activeElement === el));
    await page.keyboard.type('Quick capture');
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="pane-ready"][data-path="Quick capture.md"] .cm-content').waitFor();
    await page.keyboard.type('Hello world');
    await page.keyboard.press('Tab');
    await eventually(async () => assert.equal(await disk('Quick capture.md'), '  Hello world'));
    await page.keyboard.press('Shift+Tab');
    await eventually(async () => assert.equal(await disk('Quick capture.md'), 'Hello world'));
    const status = by('writing-status');
    await eventually(async () => assert.match(await status.innerText(), /2 words · 2 tokens/));
    await page.evaluate(() => window.notesApi.invoke('settings:set', { showTokenCount: false }));
    await eventually(async () => assert.doesNotMatch(await status.innerText(), /tokens/));
    await page.evaluate(() => window.notesApi.invoke('settings:set', { showTokenCount: true }));
    await page.keyboard.press('Enter');
    await page.keyboard.type('1. Parent');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Child');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('Next');
    await eventually(async () => assert.equal(await disk('Quick capture.md'), 'Hello world\n1. Parent\n   1. Child\n2. Next'));
    const beforeAppend = await disk('Quick capture.md');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+p' : 'Control+Shift+p');
    await by('palette-commands').locator('input').fill('Append to Markdown Note');
    await by('palette-commands').getByRole('option').first().click();
    const appendDialog = page.getByRole('dialog', { name: 'Append to Markdown note' });
    await appendDialog.getByRole('searchbox').fill('quick capt');
    await appendDialog.locator('textarea').fill('Buy milk');
    await appendDialog.getByRole('button', { name: 'Append' }).click();
    await appendDialog.waitFor({ state: 'hidden' });
    assert.equal(await disk('Quick capture.md'), beforeAppend + '\nBuy milk');
    await page.locator('.cm-content').getByText('Buy milk').first().waitFor();
    const previous = await page.evaluate(async () => {
      const entries = await window.notesApi.invoke('history:list', 'Quick capture.md');
      return window.notesApi.invoke('history:readBlob', entries[1].hash);
    });
    assert.equal(previous, beforeAppend);
    console.log('OK  Append to an open Markdown note and retain the prior version');
    await page.locator('.file-tree__row[data-path="Agenda.md"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in Terminal' }).waitFor();
    await page.getByRole('menuitem', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New File', exact: true }).click();
    await name.fill('Plain');
    await name.press('Enter');
    await page.locator('[data-testid="pane-ready"][data-path="Plain.txt"] .monaco-editor').waitFor();
    await page.keyboard.type('Hello world');
    await eventually(async () => assert.match(await status.innerText(), /2 words · 2 tokens/));
    await picker.click();
    await page.locator('.workspace-picker').getByRole('button', { name: 'New file', exact: true }).click();
    await name.fill('custom.example');
    await name.press('Enter');
    await eventually(async () => assert.equal(await disk('custom.example'), ''));
    console.log('OK  Start pane, search, naming, Markdown Tab, creation menus and token counts');
    await checkCodeEditors(page, alpha);
    const jump = async (word, selector) => {
      await by('workspace-search').click();
      await by('search-input').fill(word);
      await page.locator('.search-view__line').filter({ hasText: word }).first().click();
      const item = page.locator(selector);
      await item.waitFor();
      await eventually(async () => {
        assert.ok(await item.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return rect.top > 0 && rect.left > 0 && rect.top < innerHeight && rect.left < innerWidth;
        }), 'Match must be in the viewport');
      });
    };
    await jump('lighthouse', '[data-node-id="distant"].is-selected');
    await jump('shoreline', '[data-node-id="remote"].is-selected');
    await jump('volunteers', '[data-testid="kanban-card"].is-search-match');
    await by('workspace-search').click();
    await page.locator('.search-view__line[aria-current="true"]').filter({ hasText: 'volunteers' }).waitFor();
    assert.equal(await by('search-input').inputValue(), 'volunteers');
    console.log('OK  Search centers an offscreen Page column, Canvas card and Kanban task, then returns to the selected result');
    await open('Plan.md');
    await autosave(false);
    await by('manual-save-badge').waitFor();
    const editor = page.locator('.cm-content').first();
    await editor.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await page.keyboard.type(' + Alpha draft');
    await by('pane-save').waitFor();
    await select(null);
    assert.match(await editor.innerText(), /Alpha draft/);
    await select(bravo);
    await by('workspace-search').click();
    assert.equal(await by('search-input').inputValue(), '');
    await open('Plan.md');
    await editor.waitFor();
    assert.equal((await editor.innerText()).trim(), 'Bravo data');
    assert.deepEqual(await history(), [['initial', 'Bravo data']]);
    await select(alpha);
    await by('draft-recovery').waitFor();
    if (process.env.NOTES_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.NOTES_TEST_SCREENSHOTS, 'recovery.png') });
    assert.ok((await history()).some(([source, text]) => source === 'local-unsaved' && text === 'Alpha data + Alpha draft'));
    assert.equal(await disk('Plan.md'), 'Alpha data');
    assert.equal(await readFile(join(bravo, 'Plan.md'), 'utf8'), 'Bravo data');
    await by('draft-recovery').getByText('Dismiss').click();
    console.log('OK  Canceled picker, manual draft recovery and same-name workspace isolation');

    await open('Plan.md');
    await editor.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await page.keyboard.type(' + local');
    await writeFile(join(alpha, 'Plan.md'), 'Remote change');
    await by('conflict-bar').getByText('Accept Disk').click();
    await eventually(async () => assert.equal((await editor.innerText()).trim(), 'Remote change'));
    assert.ok((await history()).some(([source, text]) => source === 'local-unsaved' && text === 'Alpha data + local'));
    await autosave(true);
    console.log('OK  External edit keeps local text in History and loads the chosen disk version');

    await open('Failure.md');
    await writeFile(join(profile, 'deny-save'), '');
    await editor.click();
    await page.keyboard.type('Keep this');
    const failure = by('save-error');
    await failure.waitFor();
    assert.equal(await disk('Failure.md'), '');
    const workspace = await page.evaluate(() => window.notesApi.invoke('access:getWorkspace'));
    const blobs = join(profile, 'history', workspace.id, 'blobs');
    await rename(blobs, blobs + '.offline');
    try {
      await page.evaluate(() => window.notesApi.invoke('access:openWorkspaceDialog'));
      await page.waitForFunction(() => !document.body.inert);
      assert.equal((await page.evaluate(() => window.notesApi.invoke('access:getWorkspace'))).sessionId, workspace.sessionId);
      assert.match(await editor.innerText(), /Keep this/);
      await page.getByText(/Your workspace is still open/).waitFor();
    } finally {
      await rename(blobs + '.offline', blobs);
      await rm(join(profile, 'deny-save'));
    }
    await failure.getByText('Save a copy').click();
    await eventually(async () => assert.equal(await disk('Failure copy.md'), 'Keep this'));
    await failure.getByText('Retry').click();
    await failure.waitFor({ state: 'hidden' });
    await eventually(async () => assert.equal(await disk('Failure.md'), 'Keep this'));
    await page.getByRole('alert').getByText('Dismiss', { exact: true }).click();
    await page.getByRole('button', { name: 'Dismiss confirmation' }).click();
    console.log('OK  Failed save and unavailable History block switching, Save a copy and Retry recover the edit');
    await testBundle({ app, page, alpha, open, by, autosave, eventually });
    await page.getByRole('button', { name: 'Dismiss confirmation' }).click();
    await testChanges({ page, alpha, by, eventually });
    await testTasks({ page, alpha, open, by, eventually });

    const scale = (value) => page.evaluate((scale) =>
      window.notesApi.invoke('settings:set', { typography: { scale, uiFont: null, monoFont: null } }), value);
    await scale(1.5);
    const more = page.getByRole('button', { name: 'More pane actions' });
    if (await more.isVisible()) await more.click();
    await page.getByRole('button', { name: 'Split right' }).click();
    await by('md-content').nth(1).waitFor();
    const headers = page.locator('.pane .app-shell__header');
    await eventually(async () => {
      assert.equal(await headers.count(), 2);
      assert.ok(await headers.evaluateAll((els) => els.every((el) =>
        el.scrollWidth <= el.clientWidth && el.querySelector('.app-shell__title').clientWidth > 0)));
    });
    const makeTask = headers.last().getByTestId('make-task');
    if (!await makeTask.isVisible()) await more.last().press('Enter');
    await makeTask.focus();
    await page.keyboard.press('Enter');
    await by('task-title').waitFor();
    await page.keyboard.press('Escape');
    await by('task-title').waitFor({ state: 'hidden' });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w');
    await headers.nth(1).waitFor({ state: 'detached' });
    await scale(1);
    console.log('OK  Split panes at 150% text retain a visible filename and keyboard access to Make task');

    if (testPty) {
      await by('new-terminal').click();
      const terminal = by('terminal-view');
      const exited = terminal.getByText('Exited with code 0', { exact: true });
      await exited.waitFor();
      await by('terminal-start').click();
      await exited.waitFor();
      await page.keyboard.press('Meta+w');
      await terminal.waitFor({ state: 'hidden' });
      console.log('OK  macOS starts and restarts a real pseudo-terminal without loading a login shell');
    }

    await open('Launch.kanban');
    await by('kanban-card-check').first().click();
    await eventually(async () => assert.equal(await disk('Launch.kanban'), board.replace('[ ]', '[x]')));
    console.log('OK  Kanban toggle preserves surrounding Markdown exactly');
    await open('Plan.md');
    await editor.waitFor();
    await open('Launch.kanban');
    await by('kanban-card-check').first().waitFor();
    await by('pane-undo').click();
    await eventually(async () => assert.equal(await disk('Launch.kanban'), board));
    await open('Plan.md');
    await editor.waitFor();
    await open('Launch.kanban');
    await by('kanban-card-check').first().waitFor();
    await by('pane-redo').click();
    await eventually(async () => assert.equal(await disk('Launch.kanban'), board.replace('[ ]', '[x]')));
    console.log('OK  Kanban undo and redo survive navigation and save exact Markdown');

    await open('Examples.page');
    await page.locator('.nb-text input[type=checkbox]').first().click();
    await eventually(async () => assert.equal(JSON.parse(await disk('Examples.page')).nodes[0].text, example.replace('[ ] the real', '[x] the real')));
    await open('Shapes.page');
    await by('page-column-text').first().click({ position: { x: 10, y: 7 } });
    await by('notebook-page-sheet').click({ position: { x: 12, y: 12 } });
    await open('Plan.md');
    await editor.waitFor();
    console.log('OK  Page task selection skips indented code');

    await open('Letter.rtf');
    const protection = by('document-protection');
    await protection.waitFor();
    await page.locator('[data-testid="rich-editor"][contenteditable="false"]').waitFor();
    await protection.getByText('Edit a copy').click();
    await page.locator('[data-path="Letter copy.rtf"][data-testid="pane-ready"]').waitFor();
    await page.locator('[data-testid="rich-editor"][contenteditable="true"]').waitFor();
    assert.equal(await disk('Letter.rtf'), letter);
    await open('Letter.rtf');
    await protection.getByText('Back up & edit original').click();
    const rich = page.locator('[data-testid="rich-editor"][contenteditable="true"]');
    await rich.click();
    await page.keyboard.type('Revised');
    await eventually(async () => assert.match(await disk('Letter.rtf'), /Revised/));
    assert.equal(await disk('Letter original.rtf'), letter);
    console.log('OK  Native document preview, edit a copy and verified original-byte backup');

    // The mode switch shows only with both modes offered (Settings → Display).
    await page.evaluate(() => window.notesApi.invoke('settings:set', { viewModes: 'both' }));
    await by('shell-mode-toggle').click();
    await by('binder-sidebar').waitFor();
    for (let i = 1; i <= 5; i++) {
      const title = 'Handover ' + i;
      await by('binder-add-page').click();
      await by('notebook-page-title-input').fill(title);
      await page.keyboard.press('Enter');
      if (i === 4) {
        const waiting = (name) => eventually(async () =>
          assert.ok(await app.evaluate(({ app }, event) => app.listenerCount(event) > 0, name), name));
        const deliver = (name) => app.evaluate(({ app }, event) => app.emit(event), name);
        try {
          await page.keyboard.type('Fir');
          await waiting('test:deliver-move');
          await deliver('test:deliver-move');
          await waiting('test:deliver-listing');
          const pane = page.locator('[data-testid="pane-ready"][data-path="Handover 4.page"]');
          const body = pane.getByTestId('page-column-editor');
          await body.waitFor();
          assert.equal(await body.inputValue(), 'Fir');
          await page.keyboard.type('st line 4');
          assert.equal(await body.inputValue(), 'First line 4');
        } finally {
          await deliver('test:deliver-move');
          await deliver('test:deliver-listing');
        }
      } else {
        await page.keyboard.type('First line ' + i);
      }
      await eventually(async () => assert.equal(JSON.parse(await disk(title + '.page')).nodes[0]?.text, 'First line ' + i));
      assert.equal(await by('pane-ready').getAttribute('data-path'), title + '.page');
      assert.ok(await by('page-column-editor').evaluate((el) => el === document.activeElement));
    }
    assert.equal(await disk('Shapes.page'), shapes);
    console.log('OK  Blank shape and edge preserved, typing immediately after rename saved');
    await by('binder-add-page').click();
    await by('notebook-page-title-input').fill('Slow rename');
    await page.keyboard.press('Enter');
    await page.keyboard.type('First line during a slow rename');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w');
    await eventually(async () => assert.equal(JSON.parse(await disk('Slow rename.page')).nodes[0]?.text, 'First line during a slow rename'));
    console.log('OK  Closing a tab while renaming waits for the first line');
    await by('shell-mode-toggle').click();
    await open('Plan.md');
    await autosave(false);
    await by('manual-save-badge').waitFor();
    await editor.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await page.keyboard.type(' before quit');
    await by('pane-save').waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    if (!page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 900));
    console.error(errors);
    throw error;
  }
}

let app;
try {
  await Promise.all([alpha, bravo, profile].map((path) => mkdir(path)));
  for (const [file, sample] of Object.entries(codeSamples)) await writeFile(join(alpha, file), sample);
  await writeFile(join(alpha, 'Plan.md'), 'Alpha data');
  await writeFile(join(alpha, 'Failure.md'), '');
  await writeFile(join(alpha, 'Agenda.md'), 'project\nplan\nproject\nA project plan for the team');
  await writeFile(join(bravo, 'Plan.md'), 'Bravo data');
  await writeFile(join(alpha, 'Launch.kanban'), board);
  await writeFile(join(alpha, 'Examples.page'), JSON.stringify({ nodes: [column('example', 40, example)], edges: [] }));
  await writeFile(join(alpha, 'Shapes.page'), shapes);
  await writeFile(join(alpha, 'Letter.rtf'), letter);
  await writeFile(join(alpha, 'Long.page'), JSON.stringify({ nodes: [column('start', 40, 'One\nTwo'), { ...column('distant', 60, 'The lighthouse'), y: 2800 }], edges: [] }));
  await writeFile(join(alpha, 'Map.canvas'), JSON.stringify({ nodes: [column('near', 40, 'Beach'), column('remote', 6100, 'The shoreline')], edges: [] }));
  app = await launch();
  await regression(app);
  await app.close();
  app = await launch();
  const reopened = await app.firstWindow();
  await reopened.getByTestId('draft-recovery').waitFor({ timeout: 8000 });
  assert.equal(await disk('Plan.md'), 'Remote change');
  const recovered = await reopened.evaluate(async () => {
    const entries = await window.notesApi.invoke('history:list', 'Plan.md');
    return window.notesApi.invoke('history:readBlob', entries.find((entry) => entry.source === 'local-unsaved').hash);
  });
  assert.equal(recovered, 'Remote change before quit');
  await reopened.getByRole('button', { name: 'Review draft' }).click();
  await reopened.locator('[data-testid="history-entry"][data-source="local-unsaved"].is-selected').waitFor({ timeout: 8000 });
  console.log('OK  Quit, restart and review the latest unsaved draft');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
