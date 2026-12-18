/** Verify capability-based Live Web dashboards: default sandbox isolation, Read/Write/API grants, and external-edit pause. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-web-apps-'));
const workspace = join(root, 'Workspace');
const profile = join(root, 'Profile');

const okServer = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ service: 'weather', tempF: 72, path: req.url }));
});
const deniedServer = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ secret: 'should-never-reach' }));
});

let app;
try {
  await Promise.all([
    new Promise((resolve) => okServer.listen(0, '127.0.0.1', resolve)),
    new Promise((resolve) => deniedServer.listen(0, '127.0.0.1', resolve)),
  ]);
  const allowedOrigin = `http://127.0.0.1:${okServer.address().port}`;
  const deniedOrigin = `http://127.0.0.1:${deniedServer.address().port}`;

  await mkdir(profile);
  await mkdir(join(workspace, 'Notes'), { recursive: true });
  await mkdir(join(workspace, 'Dash'), { recursive: true });
  await writeFile(join(workspace, 'Notes', 'Plan.md'), '# Mission Plan\n- [ ] Build dashboard\n');

  const dashboardHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Dashboard</title></head>
<body>
  <div id="perms"></div>
  <div id="plan"></div>
  <div id="api"></div>
  <div id="write-status"></div>
  <div id="blocked-status"></div>
  <div id="live-change"></div>
  <script>
    (async () => {
      const el = (id) => document.getElementById(id);
      el('perms').textContent = JSON.stringify(window.notes.permissions);

      try {
        const text = await window.notes.readText('Notes/Plan.md');
        el('plan').textContent = 'READ_OK:' + text.split('\\n')[0];
      } catch (e) {
        el('plan').textContent = 'READ_DENIED:' + e.message;
      }

      try {
        await window.notes.writeJson('Dash/state.json', { active: true });
        el('write-status').textContent = 'WRITE_OK';
      } catch (e) {
        el('write-status').textContent = 'WRITE_DENIED:' + e.message;
      }

      try {
        await window.notes.writeText('Dash/evil.js', 'alert(1)');
        el('blocked-status').textContent = 'CODE_WRITE_UNEXPECTED';
      } catch (e) {
        el('blocked-status').textContent = 'CODE_WRITE_BLOCKED';
      }

      try {
        const res = await window.notes.fetch(${JSON.stringify(`${allowedOrigin}/current`)});
        const data = res.json();
        el('api').textContent = 'API_OK:' + data.service + ':' + data.tempF;
      } catch (e) {
        el('api').textContent = 'API_DENIED:' + e.message;
      }

      try {
        await window.notes.fetch(${JSON.stringify(`${deniedOrigin}/secret`)});
        el('api').textContent += '|LEAK';
      } catch (_e) {
        el('api').textContent += '|DENIED_BLOCKED';
      }

      window.notes.onFilesChanged((paths) => {
        el('live-change').textContent = 'CHANGED:' + paths.join(',');
      });
    })();
  </script>
</body>
</html>
`;
  await writeFile(join(workspace, 'Dash', 'Dashboard.html'), dashboardHtml);

  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });

  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const by = (id) => page.getByTestId(id);

  await by('start-pane').waitFor();
  await page.locator('.file-tree__row[data-path="Dash"]').click();
  await page.locator('.file-tree__row[data-path="Dash/Dashboard.html"]').click();

  const frame = page.frameLocator('[data-testid="web-frame"]');

  // 1. Default untrusted state: strictly sandboxed and offline — every capability call is denied.
  await by('web-permissions-bar').filter({ hasText: 'Sandboxed · offline' }).waitFor();
  await frame.locator('#plan').filter({ hasText: /^READ_DENIED:/ }).waitFor();
  await frame.locator('#write-status').filter({ hasText: /^WRITE_DENIED:/ }).waitFor();
  await frame.locator('#api').filter({ hasText: /^API_DENIED:.*\|DENIED_BLOCKED$/ }).waitFor();

  // 2. Grant Read (Workspace), Write (Folder), and the approved API origin.
  await by('web-permissions-btn').click();
  await by('web-permissions-panel').waitFor();
  await by('web-perm-read').selectOption('workspace');
  await by('web-perm-write').selectOption('folder');
  await by('web-origin-input').fill(allowedOrigin);
  await by('web-origin-add').click();

  // Dashboard reloads with active grants, reads Notes/Plan.md, writes Dash/state.json, fetches allowed API, blocks JS write & unapproved origin.
  await frame.locator('#plan').filter({ hasText: 'READ_OK:# Mission Plan' }).waitFor();
  await frame.locator('#write-status').filter({ hasText: 'WRITE_OK' }).waitFor();
  await frame.locator('#blocked-status').filter({ hasText: 'CODE_WRITE_BLOCKED' }).waitFor();
  await frame.locator('#api').filter({ hasText: 'API_OK:weather:72|DENIED_BLOCKED' }).waitFor();

  const savedJson = JSON.parse(await readFile(join(workspace, 'Dash', 'state.json'), 'utf8'));
  assert.deepEqual(savedJson, { active: true });

  // 3. External edit to Notes/Plan.md pushes a live onFilesChanged event into the dashboard.
  await writeFile(join(workspace, 'Notes', 'Plan.md'), '# Mission Plan\n- [x] Build dashboard\n');
  await frame.locator('#live-change').filter({ hasText: 'Notes/Plan.md' }).waitFor();

  // 4. External edit to Dash/Dashboard.html itself pauses all permissions until explicitly re-approved.
  await writeFile(join(workspace, 'Dash', 'Dashboard.html'), dashboardHtml.replace('<title>Dashboard</title>', '<title>Dashboard v2</title>'));
  await by('web-paused-banner').waitFor();
  await frame.locator('#plan').filter({ hasText: /READ_DENIED:.*paused/i }).waitFor();

  // Re-approving restores capabilities immediately.
  await by('web-reapprove').click();
  await by('web-paused-banner').waitFor({ state: 'detached' });
  await frame.locator('#plan').filter({ hasText: 'READ_OK:# Mission Plan' }).waitFor();

  await delay(50);
  assert.deepEqual(errors, []);
  console.log('desktop web-apps: ok');
} finally {
  okServer.close();
  deniedServer.close();
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
