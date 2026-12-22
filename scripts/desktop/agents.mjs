/** Drive Settings, then use the copied configuration from a real stdio MCP client. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-agents-'));
const workspace = join(root, 'Project');
const other = join(root, 'Other');
const profile = join(root, 'Profile');
const bundle = process.argv[2] && resolve(process.argv[2]);
const client = new Client({ name: 'notes-test', version: '1' });
let app;
try {
  await Promise.all([mkdir(workspace), mkdir(other), mkdir(profile)]);
  await mkdir(join(workspace, 'Ideas'));
  const disk = (name) => readFile(join(workspace, name), 'utf8');
  await writeFile(join(workspace, 'Plan.md'), 'Unicorns');
  const long = 'a'.repeat(32767) + '🌱\nEnd';
  await writeFile(join(workspace, 'Long.md'), long);
  await writeFile(join(workspace, 'CLAUDE.md'), 'Keep these rules.');
  await writeFile(join(workspace, '.secret.md'), 'Unicorns');
  await writeFile(join(workspace, 'code.js'), 'Unicorns');
  await mkdir(join(workspace, 'Reading'));
  await writeFile(join(workspace, 'Reading', 'Start.md'), '[Next](Next.md) [Code](../code.js)');
  await writeFile(join(workspace, 'Reading', 'Next.md'), 'The next note');
  await writeFile(join(workspace, 'Reading', 'Large.md'), 'x'.repeat(410000));
  await writeFile(join(other, 'Plan.md'), 'Private');
  // Drive the full Workspace interface, not a new Calm install (isolated.cjs does the same in development).
  if (bundle) await writeFile(join(profile, 'settings.json'), JSON.stringify({ interfacePreset: 'power' }));
  app = await electron.launch(bundle ? {
    executablePath: join(bundle, 'Contents/MacOS/Notes App'),
    args: ['--user-data-dir=' + profile, '--bench-workspace', workspace],
    cwd: root,
    env: { ...process.env, HOME: root, CFFIXED_USER_HOME: root, NODE_ENV: 'production' },
  } : {
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NOTES_TEST_PROFILE: profile, NODE_ENV: 'production' },
  });
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), profile);
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => console.error('Renderer error', error.message));
  page.on('crash', () => console.error('Renderer crashed'));
  const clipboard = await app.evaluateHandle(({ clipboard }) => {
    const writes = [];
    const stub = (text) => writes.push(text);
    clipboard.writeText = stub;
    if (clipboard.writeText !== stub) throw new Error('Cannot stub clipboard');
    return writes;
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  // AI agents is on the General page of Settings.
  const settings = async () => {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
    await page.getByTestId('settings-tab-general').click();
  };
  await page.getByTestId('start-pane').waitFor();
  await settings();
  const enable = page.getByLabel('Enable local MCP for this workspace session');
  const allow = page.getByLabel('Agent access', { exact: true });
  await enable.waitFor();
  assert.equal(await enable.isChecked(), false);
  await button('Create AGENTS.md').click();
  await page.getByText(/Created AGENTS.md/).waitFor();
  assert.match(await disk('AGENTS.md'), /Notes App workspace/);
  await writeFile(join(workspace, 'AGENTS.md'), 'User rules');
  await button('Create AGENTS.md').click();
  await page.getByText(/AGENTS.md already exists/).waitFor();
  assert.equal(await disk('AGENTS.md'), 'User rules');
  assert.equal(await disk('CLAUDE.md'), 'Keep these rules.');
  await enable.click();
  await button('Copy Codex config').click();
  await button('Copy Claude Code config').click();
  await page.getByText(/Copied JSON/).waitFor();
  const [toml, json] = await clipboard.evaluate((writes) => writes);
  const { command, args } = JSON.parse(json).mcpServers.notes_app;
  assert.ok(toml.includes(JSON.stringify(args)));
  if (bundle) assert.ok(args[0].includes('/app.asar.unpacked/'));
  assert.equal(command, 'node');
  if (process.platform !== 'win32') assert.equal((await stat(args[1])).mode & 0o777, 0o600);
  const connection = JSON.parse(await readFile(args[1], 'utf8'));
  assert.ok(!toml.includes(connection.token) && !json.includes(connection.token));
  const direct = (request) => new Promise((resolve, reject) => {
    const socket = createConnection({ path: connection.endpoint }, () => socket.write(JSON.stringify(request) + '\n'));
    let reply = '';
    socket.setTimeout(5000, () => socket.destroy(new Error('Timeout')));
    socket.on('data', (data) => { reply += data; });
    socket.on('error', reject);
    socket.on('end', () => resolve(reply));
  });
  for (const request of [
    { token: 'wrong', name: 'notes_discover', args: {} },
    { token: connection.token, name: 'fs:readText', args: { path: 'Plan.md' } },
    { token: connection.token, name: 'notes_read', args: { action: 'read_document', input: { path: 'Plan.md', unknown: 1 } } },
  ]) assert.ok(JSON.parse(await direct(request)).error);
  await client.connect(new StdioClientTransport({ command, args, cwd: root }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['notes_discover', 'notes_read', 'notes_write']);
  assert.ok(!JSON.stringify(tools).includes('add_task'));
  assert.equal(tools.find((t) => t.name === 'notes_write').annotations.readOnlyHint, false);
  const invoke = async (name, params = {}, error = false) => {
    const reply = await client.callTool({ name, arguments: params });
    assert.equal(!!reply.isError, error, JSON.stringify(reply));
    return error ? reply.content[0].text : JSON.parse(reply.content[0].text);
  };
  const discover = (params) => invoke('notes_discover', params);
  assert.ok((await discover({})).topics.some((t) => t.topic === 'wiki'));
  assert.ok((await discover({ topic: 'wiki' })).workflow.includes('preview_wiki'));
  const routes = new Map();
  for (const section of (await discover({})).topics) {
    for (const action of section.actions) {
      const detail = await discover({ action });
      assert.ok(detail.input.properties);
      routes.set(action, detail.tool);
    }
  }
  const call = (action, input = {}, error = false) => invoke(routes.get(action), { action, input }, error);
  assert.equal((await call('get_workspace')).name, 'Project');
  assert.equal((await discover({ action: 'edit_note' })).enabled, false);
  await invoke('notes_read', { action: 'edit_note', input: {} }, true);
  assert.ok(!(await call('list_documents')).entries.some((e) => ['code.js', '.secret.md'].includes(e.path)));
  assert.deepEqual((await call('search_workspace', { query: 'unicorn' })).hits.map((h) => h.path), ['Plan.md']);
  const bundleRead = (scope, options = {}, error = false) => call('build_context_bundle', { scope, ...options }, error);
  const files = (...paths) => ({ kind: 'files', paths });
  const start = files('Reading/Start.md');
  const linkedBundle = await bundleRead(start);
  assert.deepEqual(linkedBundle.files.map(f => f.path), ['Reading/Start.md', 'Reading/Next.md']);
  assert.ok(linkedBundle.text.includes('The next note') && !linkedBundle.text.includes('Unicorns'));
  assert.equal(linkedBundle.bytes, Buffer.byteLength(linkedBundle.text));
  assert.equal((await bundleRead(start, { includeNeighbours: false })).files.length, 1);
  assert.equal((await bundleRead(start, { exclude: ['Reading/Next.md'] })).relationships, 0);
  const folder = await bundleRead({ kind: 'folder', path: 'Reading' }, { exclude: ['Reading/Large.md'] });
  assert.equal(folder.files.length, 2);
  for (const path of ['../Other/Plan.md', '.secret.md', 'code.js']) await bundleRead(files(path), {}, true);
  await bundleRead(start, { unsaved: { 'Plan.md': 'injected' } }, true);
  await bundleRead({ kind: 'folder', path: '..' }, {}, true);
  assert.match(await bundleRead(files('Reading/Large.md'), {}, true), /too large/);
  const create = { path: 'Ideas/New.page', text: 'A new idea' };
  await call('create_page', create, true);
  for (const path of ['.secret.md', 'code.js', '../Other/Plan.md']) await call('read_document', { path }, true);
  await allow.selectOption('create');
  await page.locator('.settings__pill').filter({ hasText: 'Read + create Pages' }).waitFor();
  await call('create_note', { path: 'Disabled.md', text: 'Disabled' }, true);
  for (const path of ['../Other/Escape.page', '/Escape.page', '.git/Bad.page', 'Plan.md', 'Missing/Test.page']) {
    await call('create_page', { path }, true);
  }
  await call('create_page', { ...create, text: '<html>blocked</html>' }, true);
  await call('create_page', create);
  await call('create_page', { ...create, text: 'overwrite' }, true);
  assert.equal(JSON.parse(await disk(create.path)).nodes[0].text, create.text);
  const cardId = JSON.parse(await disk(create.path)).nodes[0].id;
  const cards = await bundleRead({ kind: 'board', path: create.path, nodeIds: [cardId] });
  assert.equal(cards.cards, 1);
  assert.ok(cards.text.includes(create.text));
  assert.equal(JSON.parse((await call('read_document', { path: create.path })).text).nodes[0].text, create.text);
  assert.ok((await page.evaluate(() => window.notesApi.invoke('history:list', 'Ideas/New.page'))).length);
  await enable.click();
  await allow.waitFor({ state: 'hidden' });
  await call('get_workspace', {}, true);
  await enable.click();
  await allow.waitFor();
  assert.equal((await call('get_workspace')).canCreatePage, false);
  assert.notEqual(JSON.parse(await readFile(args[1], 'utf8')).token, connection.token);
  await allow.selectOption('edit');
  await page.locator('.settings__pill').filter({ hasText: 'Read + edit' }).waitFor();
  assert.equal((await discover({ action: 'edit_note' })).enabled, true);
  const read = (path) => call('read_document', { path });
  const chunk = await read('Long.md');
  assert.equal(chunk.nextOffset, 32767);
  const remainder = { path: chunk.path, offset: chunk.nextOffset, revision: chunk.revision };
  assert.equal(chunk.text + (await call('read_document', remainder)).text, long);
  await call('edit_note', { path: chunk.path, text: 'New line', revision: chunk.revision });
  await call('read_document', remainder, true);
  const draft = await call('draft_note', {
    path: 'Ideas/Phase #1.md', title: 'Launch', sections: [{ heading: 'Decision', body: 'Ship now' }], sources: ['Plan.md'],
  });
  await assert.rejects(disk(draft.path), { code: 'ENOENT' });
  await call('create_note', draft);
  const outline = await call('outline', { path: draft.path });
  const { offset, endOffset } = outline.headings.find((h) => h.heading === '## Decision');
  const section = await call('read_document', { path: draft.path, revision: outline.revision, offset, endOffset });
  assert.equal(section.text.trim(), '## Decision\n\nShip now');
  const initial = await read(draft.path);
  assert.ok(initial.text.includes('../Plan.md'));
  const change = { path: draft.path, revision: initial.revision, match: 'Ship now', text: 'Review first' };
  await call('edit_note', change);
  await call('edit_note', change, true);
  assert.ok((await disk(draft.path)).includes('Review first'));
  await call('edit_note', { path: 'AGENTS.md', revision: (await read('AGENTS.md')).revision, text: 'bad' }, true);
  const wiki = { path: 'Index.md', title: 'Project wiki', items: [{ path: draft.path, section: 'Launch' }, { path: create.path }] };
  const preview = await call('preview_wiki', wiki);
  await assert.rejects(disk(wiki.path), { code: 'ENOENT' });
  await call('create_wiki', wiki);
  assert.equal(await disk(wiki.path), preview.text);
  // A wiki article: checked links and image, opens in Article view.
  await writeFile(join(workspace, 'Ideas', 'cover.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'));
  await page.waitForTimeout(800);
  const article = {
    path: 'Ideas/Launch plan.md', title: 'Launch plan', summary: 'How the project ships', aliases: ['Go-live'], tags: ['project'],
    image: 'Ideas/cover.png', facts: [{ label: 'Owner', value: 'Ana' }, { label: 'Target date', value: '2027-03-01' }],
    lead: 'The **launch plan** sets out how the project ships.', sections: [{ heading: 'Stages', body: 'Beta, then general release.' }, { heading: 'Risks', body: 'Timing.' }],
    seeAlso: [{ path: wiki.path, summary: 'All project notes' }], sources: [{ path: 'Plan.md' }],
  };
  assert.match(await call('preview_article', { ...article, facts: [{ label: 'Image', value: 'x' }] }, true), /Rename the fact/);
  assert.match(await call('preview_article', { ...article, seeAlso: [{ path: 'Missing.md' }] }, true), /list_documents/);
  const articlePreview = await call('preview_article', article);
  await assert.rejects(disk(article.path), { code: 'ENOENT' });
  assert.equal((await call('create_article', article)).opensAs, 'article');
  const articleText = await disk(article.path);
  assert.equal(articleText, articlePreview.text);
  for (const expected of ['layout: article', 'image: "./cover.png"', 'owner: Ana', 'target-date: "2027-03-01"', '- [Index](../Index.md) — All project notes', '- [Plan](../Plan.md)']) {
    assert.ok(articleText.includes(expected), expected);
  }
  const ideas = page.locator('.file-tree__row[data-path="Ideas"]');
  const ideasOpen = (await ideas.getAttribute('aria-expanded')) === 'true';
  if (!ideasOpen) await ideas.click();
  await page.locator('.file-tree__row[data-path="Ideas/Launch plan.md"]').click();
  await page.getByTestId('article-infobox').filter({ hasText: 'Target date' }).waitFor();
  await page.locator('.note-facts img').waitFor();
  await page.locator('.note-contents').first().waitFor({ state: 'attached' });
  console.log('OK  Wiki article created over MCP and opened in Article view');
  if (!ideasOpen) await ideas.click();
  await settings();
  const links = (await call('links', { path: draft.path })).links;
  assert.ok(links.some((l) => l.path === wiki.path && l.direction === 'in'));
  assert.ok(links.some((l) => l.path === 'Plan.md' && l.direction === 'out'));
  const path = 'Roadmap.canvas';
  await call('create_canvas', { path, operations: [{ op: 'add_text', id: 'start', text: 'Start', x: 0, y: 0 }] });
  const canvas = await read(path);
  await call('edit_spatial', { path, revision: canvas.revision, operations: [
    { op: 'set_text', id: 'start', text: 'Should not be saved' },
    { op: 'connect', id: 'invalid', fromNode: 'start', toNode: 'unknown' },
  ] }, true);
  assert.equal(await disk(path), canvas.text);
  await call('edit_spatial', { path, revision: canvas.revision, operations: [
    { op: 'add_file', id: 'file', file: draft.path, x: 400, y: 0 },
    { op: 'connect', id: 'next', fromNode: 'start', toNode: 'file', label: 'Next' },
  ] });
  assert.equal(JSON.parse(await disk(path)).edges[0].toNode, 'file');
  assert.equal((await call('outline', { path })).connections[0].toNode, 'file');
  const board = 'Tasks.kanban';
  const task = { board, boardRevision: null, lane: 0, title: 'Review plan',
    source: draft.path, sourceRevision: (await read(draft.path)).revision, anchor: { kind: 'line', line: 5 } };
  const linked = await call('add_task', task);
  assert.match(linked.task.raw, /Phase%20%231\.md#L5$/);
  assert.ok(linked.operationId);
  const boardState = await read(board);
  assert.equal(boardState.lanes[0].title, 'To Do');
  await call('add_task', { ...task, boardRevision: boardState.revision }, true);
  await page.locator('.file-tree__row[data-path="Ideas"]').click();
  await page.locator('.file-tree__row[data-path="Ideas/New.page"]').click();
  await page.getByTestId('page-column-text').filter({ hasText: create.text }).waitFor();
  const originalPage = await read(create.path);
  const node = JSON.parse(originalPage.text).nodes[0];
  await call('edit_spatial', { path: create.path, revision: originalPage.revision,
    operations: [{ op: 'set_text', id: node.id, text: 'Updated idea' }] });
  await page.getByTestId('page-column-text').filter({ hasText: 'Updated idea' }).waitFor();
  const pageTask = await call('add_task', { ...task, boardRevision: boardState.revision,
    source: create.path, sourceRevision: (await read(create.path)).revision, anchor: { kind: 'node', id: node.id } });
  assert.ok(pageTask.task.raw.endsWith('#node=' + node.id));
  const undo = await page.evaluate((id) => window.notesApi.invoke('ops:undo', id, false), pageTask.operationId);
  assert.equal(undo.ok, true);
  assert.equal(await disk(board), boardState.text);
  await page.evaluate(() => window.notesApi.invoke('settings:set', { autoSave: false }));
  await page.locator('.file-tree__row[data-path="Plan.md"]').click();
  await page.locator('[data-testid="pane-ready"][data-path="Plan.md"] .cm-content').click();
  await page.keyboard.type(' draft');
  await page.getByTestId('pane-save').waitFor();
  assert.equal((await call('get_workspace')).activeDocument, 'Plan.md');
  const saved = await read('Plan.md');
  assert.equal(saved.text, 'Unicorns');
  const diskBundle = await bundleRead(files('Plan.md'), { includeNeighbours: false });
  assert.equal(diskBundle.files[0].unsaved, false);
  assert.ok(diskBundle.text.includes('Unicorns') && !diskBundle.text.includes(' draft'));
  console.log('OK  MCP bundles saved documents, neighbours, folders and cards within read access');
  assert.match(await call('edit_note', { path: 'Plan.md', revision: saved.revision, text: 'Bad' }, true), /pending edits/);
  assert.equal(await disk('Plan.md'), 'Unicorns');
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, other);
  await button('Open…').click();
  await page.getByText('Other', { exact: true }).first().waitFor();
  await call('read_document', { path: 'Plan.md' }, true);
  await assert.rejects(stat(args[1]), { code: 'ENOENT' });
  console.log('OK  MCP discovery, scopes, draft privacy, note and wiki links, Canvas, Page refresh, linked task undo and revocation');
} finally {
  await client.close();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
