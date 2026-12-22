/** Verify Notebook Page drag-bar corner alignment and local Ollama LLM article SVG tasks end-to-end. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-llm-page-'));
const workspace = join(root, 'Workspace');
const profile = join(root, 'Profile');
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

const mockSvg = (color) =>
  `<think>Sketching clean icon</think>\n\`\`\`svg\n<svg viewBox="0 0 128 128" width="128" height="128" onload="bad()"><script>evil()</script><rect x="12" y="12" width="104" height="104" rx="20" fill="${color}"/><circle cx="64" cy="64" r="28" fill="white"/></svg>\n\`\`\``;

let chatCalls = 0;
const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/tags') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'llama3.2:latest' }] }));
    return;
  }
  if (req.method === 'POST' && req.url === '/api/chat') {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      chatCalls++;
      const payload = JSON.parse(raw);
      const userPrompt = payload.messages?.[1]?.content ?? '';
      const content = userPrompt.includes('infobox') ? mockSvg('teal') : mockSvg('coral');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { role: 'assistant', content } }));
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

let app;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const mockUrl = `http://127.0.0.1:${address.port}`;

  await mkdir(profile);
  await mkdir(workspace);

  const pageDoc = {
    nodes: [
      { id: 'col1', type: 'text', text: 'First text box on the page.', x: 40, y: 40, width: 320, height: 80 },
    ],
    edges: [],
  };
  await writeFile(join(workspace, 'Sheet.page'), JSON.stringify(pageDoc, null, 2));

  const articleDoc = [
    '---',
    'layout: article',
    'summary: Spacecraft propulsion using light pressure.',
    '---',
    '',
    '# Solar Sail',
    '',
    'A **solar sail** uses radiation pressure for thrust.',
    '',
    '## Propulsion',
    '',
    'Photons transfer momentum upon reflection.',
    '',
    '## Telemetry',
    '',
    'Deep-space optical beacons keep contact.',
    '',
  ].join('\n');
  await mkdir(join(workspace, 'Space'));
  await writeFile(join(workspace, 'Space', 'Solar.md'), articleDoc);

  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });

  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const by = (id) => page.getByTestId(id);
  const open = (name) => page.locator(`.file-tree__row[data-path="${name}"]`).click();

  await by('start-pane').waitFor();

  // 1. Verify Notebook Page text box drag handle joins flush with zero top-right curve.
  await open('Sheet.page');
  const column = by('page-column').first();
  await column.waitFor();
  await column.hover();
  const handle = by('page-column-handle').first();
  await handle.waitFor();

  const geom = await column.evaluate((col) => {
    const bar = col.querySelector('.nb-item__bar');
    const cs = getComputedStyle(col);
    const colRect = col.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    return {
      topLeftRadius: cs.borderTopLeftRadius,
      topRightRadius: cs.borderTopRightRadius,
      bottomRightRadius: cs.borderBottomRightRadius,
      leftDiff: Math.abs(barRect.left - colRect.left),
      rightDiff: Math.abs(barRect.right - colRect.right),
      seamDiff: Math.abs(barRect.bottom - colRect.top),
    };
  });
  assert.equal(geom.topLeftRadius, '0px', 'text box top-left corner should be square under drag bar');
  assert.equal(geom.topRightRadius, '0px', 'text box top-right corner should be square under drag bar');
  assert.notEqual(geom.bottomRightRadius, '0px', 'text box bottom corners should remain rounded');
  assert.ok(geom.leftDiff <= 1, `bar left edge should align with box (diff ${geom.leftDiff})`);
  assert.ok(geom.rightDiff <= 1, `bar right edge should align with box (diff ${geom.rightDiff})`);
  assert.ok(geom.seamDiff <= 1, `bar bottom edge should meet box top flush (diff ${geom.seamDiff})`);

  // 2. Configure local Ollama endpoint in Settings → AI and load models.
  await page.keyboard.press(`${modifier}+,`);
  await by('settings-tab-ai').click();
  await by('llm-settings').waitFor();
  await by('llm-base-url').fill(mockUrl);
  await by('llm-test').click();
  await by('llm-status').filter({ hasText: /Connected — loaded 2 models/ }).waitFor();
  assert.equal(await by('llm-model').inputValue(), 'llama3.2:latest');

  const task = by('llm-task-generate-icon');
  const exportFile = async () => {
    await task.getByText('Export Markdown').click();
    await task.getByLabel('Workspace path').fill('Space/Icon.md');
    await task.getByText('Save Markdown').click();
  };
  await exportFile();
  await by('llm-tasks').getByText('Saved Space/Icon.md in this workspace.').waitFor();
  const taskPath = join(workspace, 'Space', 'Icon.md');
  const exported = await readFile(taskPath, 'utf8');
  assert.ok(exported.includes('type: task') && exported.includes('kind: svg-icon') && !exported.includes(mockUrl));
  await exportFile();
  await task.getByText(/File already exists/).waitFor();
  await task.getByText('Cancel').click();
  await by('llm-task-file').setInputFiles(taskPath);
  const draft = by('llm-task-new');
  await draft.waitFor();
  assert.equal(await draft.getByLabel('Output action').inputValue(), 'svg-icon');
  assert.ok((await draft.getByLabel('Prompt template').inputValue()).includes('{{title}}'));
  await draft.getByLabel('Task name').fill('Imported icon');
  await draft.getByText('Save task').click();
  await by('llm-tasks').getByText('Imported icon', { exact: true }).waitFor();
  assert.equal(await readFile(taskPath, 'utf8'), exported);
  console.log('OK  Markdown task export, overwrite protection and review before import');

  // 3. Open the nested Article, right-click the "Propulsion" heading, and generate an SVG icon filed under assets/svg/solar-sail/.
  await page.locator('.file-tree__row[data-path="Space"]').click();
  await open('Space/Solar.md');
  await by('article-view').waitFor();
  const heading = by('article-view').locator('h2', { hasText: 'Propulsion' });
  await heading.waitFor();
  await heading.click({ button: 'right' });

  const menu = by('article-context-menu');
  await menu.waitFor();
  await assert.doesNotReject(() => menu.getByText('Section "Propulsion"').waitFor());
  await by('article-menu-task-generate-icon').click();

  await by('llm-done').waitFor();
  await by('markdown-view').waitFor();
  await by('view-article').click();
  const svgFile = join(workspace, 'assets', 'svg', 'solar-sail', 'propulsion-icon.svg');
  const svgText = await readFile(svgFile, 'utf8');
  assert.ok(svgText.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(!svgText.includes('<script'), 'sanitizer must strip scripts');
  assert.ok(!svgText.includes('onload'), 'sanitizer must strip event handlers');
  // Verify the article's own folder stays clean (no SVG dumped beside Solar.md).
  assert.deepEqual((await readdir(join(workspace, 'Space'))).sort(), ['Icon.md', 'Solar.md']);

  // Verify the SVG is rendered live inside Article view right away.
  const img = by('article-view').locator('img[src*="propulsion-icon.svg"]');
  await img.waitFor();
  const loaded = await img.evaluate((el) => el.complete && el.naturalWidth > 0);
  assert.equal(loaded, true, 'generated SVG should render live in Article view');

  // Wait for autosave and verify Space/Solar.md uses a clean relative link to assets/svg/solar-sail/.
  const deadline = Date.now() + 8000;
  let savedMd = '';
  while (Date.now() < deadline) {
    savedMd = await readFile(join(workspace, 'Space', 'Solar.md'), 'utf8');
    if (savedMd.includes('../assets/svg/solar-sail/propulsion-icon.svg')) break;
    await delay(50);
  }
  assert.match(savedMd, /## Propulsion\n\n!\[Propulsion\]\(\.\.\/assets\/svg\/solar-sail\/propulsion-icon\.svg\)\n\nPhotons/);

  // 4. Right-click the Article header to generate an Infobox icon, then Undo it.
  await by('article-view').locator('.note-page > header').click({ button: 'right' });
  await by('article-context-menu').waitFor();
  await by('article-menu-task-generate-icon').click();
  await by('llm-done').waitFor();
  await by('markdown-view').waitFor();
  await by('view-article').click();
  await by('article-infobox').waitFor();
  const infoboxImg = by('article-infobox').locator('img[src*="assets/svg/solar-sail/icon.svg"]');
  await infoboxImg.waitFor();
  assert.ok(await stat(join(workspace, 'assets', 'svg', 'solar-sail', 'icon.svg')));

  // Undo should remove the infobox image and trash the generated SVG file.
  await by('llm-undo').click();
  await by('article-infobox').waitFor({ state: 'detached' });
  await page.getByText('Undid AI task.').waitFor();
  let existsAfterUndo = true;
  try {
    await stat(join(workspace, 'assets', 'svg', 'solar-sail', 'icon.svg'));
  } catch {
    existsAfterUndo = false;
  }
  assert.equal(existsAfterUndo, false, 'undo should trash generated SVG file');
  assert.equal(chatCalls, 2);
  assert.deepEqual(errors, []);
  console.log('desktop llm-and-page: ok');
} finally {
  server.close();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
