/**
 * Record an animated demo GIF of Notes App (`docs/assets/demo.gif`) against a
 * disposable workspace and Electron profile.
 *
 * Usage:
 *   npm run demo:gif
 *   NOTES_DEMO_OUT=docs/assets/demo.gif node scripts/desktop/record-demo.mjs
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { encodeGif } from './gif-encode.mjs';

const OUTPUT_PATH = resolve(process.env.NOTES_DEMO_OUT ?? 'docs/assets/demo.gif');
const FRAMES_DIR = process.env.NOTES_DEMO_FRAMES ? resolve(process.env.NOTES_DEMO_FRAMES) : null;
const WIN_W = 1200;
const WIN_H = 750;
const GIF_W = 960;
const GIF_H = 600;

const LAUNCH_PLAN = [
  '# Launch Plan',
  '',
  'Notes App keeps every note, Page, whiteboard, Kanban board, and HTML tool as plain files on disk—editable by humans and AI coding agents alike.',
  '',
  '## Linked Workspace Files',
  '',
  '- Visual overview in [System Map](./System%20Map.canvas)',
  '- Freeform notes & live widget in [Architecture](./Architecture.page)',
  '- Task tracking in [Sprint](./Sprint.kanban)',
  '',
  '> Plain files on disk. Live preview on screen. Zero database lock-in.',
  '',
  '## Launch Checklist',
  '',
  '- [x] Verify **mtime + SHA-256** safe co-editing & local History',
  '- [x] Pass all 11 performance budgets (`408 ms` cold start)',
  '- [ ] Package signed macOS & Windows builds',
].join('\n');

const SPRINT_KANBAN = [
  '---',
  'kanban-plugin: board',
  '---',
  '',
  '## Next',
  '',
  '- [ ] Add single-instance window lock #core @{2026-12-18}',
  '- [ ] Wire platform icons from SVG #ui',
  '',
  '## In Progress',
  '',
  '- [ ] Run daily dogfooding soak test #qa',
  '- [ ] Review external agent edits #ai',
  '\t[Source](./Launch%20Plan.md#L10)',
  '',
  '## Done',
  '',
  '**Complete**',
  '- [x] Fix macOS native PTY teardown #core',
  '- [x] Pass all 696 Vitest & E2E checks #qa',
  '',
].join('\n');

const INLINE_WIDGET_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Performance Budgets</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    background: #14171f;
    color: #e6ebf5;
    padding: 16px;
  }
  .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px; }
  h3 { font-size: 14px; font-weight: 600; letter-spacing: 0.01em; }
  .pill { font-size: 11px; color: #5eead4; background: rgba(45, 212, 191, 0.14); padding: 2px 8px; border-radius: 999px; font-weight: 600; }
  .row { margin-bottom: 10px; }
  .row:last-child { margin-bottom: 0; }
  .meta { display: flex; justify-content: space-between; font-size: 12px; color: #9fb0c9; margin-bottom: 4px; }
  .meta strong { color: #f3f6fc; font-weight: 600; }
  .track { height: 7px; border-radius: 999px; background: #232938; overflow: hidden; }
  .fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #38bdf8, #34d399); }
</style>
</head>
<body>
  <div class="head">
    <h3>Live Performance Budgets</h3>
    <span class="pill">11 / 11 PASS</span>
  </div>
  <div class="row">
    <div class="meta"><span>Cold Start</span><strong>408 ms / 1500 ms</strong></div>
    <div class="track"><div class="fill" style="width: 27%"></div></div>
  </div>
  <div class="row">
    <div class="meta"><span>Keystroke to Paint</span><strong>7.2 ms / 16 ms</strong></div>
    <div class="track"><div class="fill" style="width: 45%"></div></div>
  </div>
  <div class="row">
    <div class="meta"><span>Workspace Search</span><strong>17 ms / 50 ms</strong></div>
    <div class="track"><div class="fill" style="width: 34%"></div></div>
  </div>
  <div class="row">
    <div class="meta"><span>1,000-Card Pan &amp; Zoom</span><strong>145 fps</strong></div>
    <div class="track"><div class="fill" style="width: 92%"></div></div>
  </div>
</body>
</html>`;

const ARCHITECTURE_PAGE = JSON.stringify({
  nodes: [
    {
      id: 'col-notes',
      type: 'text',
      x: 40,
      y: 32,
      width: 370,
      height: 230,
      text: [
        '## Local-First Architecture',
        '',
        'Every document is a plain file on disk with **zero SQLite lock-in**.',
        '',
        '- [x] CodeMirror 6 live preview for `.md`',
        '- [x] JSON Canvas 1.0 for `.page` & `.canvas`',
        '- [x] Sandboxed `workspace-web://` HTML cards',
        '- [ ] Signed macOS & Windows installers',
      ].join('\n'),
    },
    {
      id: 'col-widget',
      type: 'text',
      x: 444,
      y: 32,
      width: 360,
      height: 230,
      text: INLINE_WIDGET_HTML,
    },
    {
      id: 'col-safety',
      type: 'text',
      x: 40,
      y: 292,
      width: 764,
      height: 118,
      text: [
        '### Co-Editing Safety Net',
        '',
        'Before every write, `write-path` checks file `mtime` + SHA-256 digest and snapshots local History so AI agents and humans can edit the same workspace safely without conflicts silently overwriting typing.',
      ].join('\n'),
    },
  ],
  edges: [],
}, null, 2);

const SYSTEM_MAP_CANVAS = JSON.stringify({
  nodes: [
    {
      id: 'disk',
      type: 'text',
      x: 40,
      y: 170,
      width: 240,
      height: 140,
      color: '4',
      text: '### Plain Files on Disk\n\n`.md` · `.page` · `.canvas`\n`.kanban` · `.html` · media',
    },
    {
      id: 'app',
      type: 'text',
      x: 390,
      y: 60,
      width: 245,
      height: 145,
      color: '5',
      text: '### Notes App\n\nLive preview, spatial boards,\nKanban, sandboxed HTML,\ninstant BM25 search',
    },
    {
      id: 'agents',
      type: 'text',
      x: 390,
      y: 270,
      width: 245,
      height: 135,
      color: '6',
      text: '### AI Coding Agents\n\nRead & edit workspace files\ndirectly or ingest Context Bundles',
    },
    {
      id: 'history',
      type: 'text',
      x: 775,
      y: 60,
      width: 235,
      height: 130,
      color: '3',
      text: '### Local History\n\nContent-addressed snapshots\nwith diff & one-click Restore',
    },
    {
      id: 'plan-file',
      type: 'file',
      file: 'Launch Plan.md',
      x: 775,
      y: 240,
      width: 235,
      height: 165,
      color: '2',
    },
  ],
  edges: [
    { id: 'e1', fromNode: 'disk', fromSide: 'right', toNode: 'app', toSide: 'left', label: 'live watch' },
    { id: 'e2', fromNode: 'disk', fromSide: 'right', toNode: 'agents', toSide: 'left', label: 'direct co-edit' },
    { id: 'e3', fromNode: 'app', fromSide: 'bottom', toNode: 'agents', toSide: 'top', label: 'Context Bundle' },
    { id: 'e4', fromNode: 'app', fromSide: 'right', toNode: 'history', toSide: 'left', label: 'mtime + SHA-256' },
    { id: 'e5', fromNode: 'agents', fromSide: 'right', toNode: 'plan-file', toSide: 'left', label: 'updates live' },
  ],
}, null, 2);

const BUDGET_METER_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Workspace Health Studio</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    background: radial-gradient(circle at top right, #1d283a, #10131a 65%);
    color: #eaf0fa;
    padding: 28px 32px;
    min-height: 100vh;
  }
  .badge { display: inline-block; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #38bdf8; background: rgba(56, 189, 248, 0.14); padding: 4px 10px; border-radius: 999px; margin-bottom: 10px; font-weight: 600; }
  h1 { font-size: 24px; font-weight: 650; margin-bottom: 6px; }
  p { font-size: 14px; color: #94a3b8; margin-bottom: 24px; max-width: 560px; line-height: 1.5; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 22px; }
  .card { background: rgba(255,255,255,0.04); border: 1px solid rgba(148,163,184,0.16); border-radius: 12px; padding: 16px; }
  .label { font-size: 12px; color: #94a3b8; margin-bottom: 6px; }
  .val { font-size: 26px; font-weight: 700; color: #f8fafc; }
  .sub { font-size: 12px; color: #34d399; margin-top: 4px; }
  .chart { background: rgba(255,255,255,0.03); border: 1px solid rgba(148,163,184,0.16); border-radius: 12px; padding: 18px; }
  .chart-title { font-size: 13px; font-weight: 600; margin-bottom: 14px; color: #cbd5e1; }
  .bars { display: flex; align-items: flex-end; gap: 14px; height: 130px; }
  .bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 8px; height: 100%; justify-content: flex-end; }
  .bar { width: 100%; border-radius: 6px 6px 2px 2px; background: linear-gradient(180deg, #38bdf8, #6366f1); }
  .bar-lbl { font-size: 11px; color: #94a3b8; }
</style>
</head>
<body>
  <span class="badge">Sandboxed workspace-web:// · Offline</span>
  <h1>Interactive Local HTML Tool</h1>
  <p>Run real HTML, CSS, and JavaScript dashboards or visualizations directly inside your workspace with zero network access and live hot-reload.</p>
  <div class="grid">
    <div class="card"><div class="label">Cold Start</div><div class="val">408 ms</div><div class="sub">Target ≤ 1,500 ms</div></div>
    <div class="card"><div class="label">Keystroke Paint</div><div class="val">7.2 ms</div><div class="sub">Target ≤ 16 ms</div></div>
    <div class="card"><div class="label">Idle CPU</div><div class="val">0.0%</div><div class="sub">Zero polling loops</div></div>
  </div>
  <div class="chart">
    <div class="chart-title">Workspace File Mix (10,000-Note Bench)</div>
    <div class="bars" id="bars"></div>
  </div>
  <script>
    const data = [
      { label: 'Notes', pct: 86 },
      { label: 'Pages', pct: 54 },
      { label: 'Canvas', pct: 68 },
      { label: 'Kanban', pct: 42 },
      { label: 'HTML', pct: 62 },
      { label: 'Media', pct: 35 },
    ];
    const host = document.getElementById('bars');
    for (const item of data) {
      const col = document.createElement('div');
      col.className = 'bar-col';
      col.innerHTML = '<div class="bar" style="height:' + item.pct + '%"></div><div class="bar-lbl">' + item.label + '</div>';
      host.appendChild(col);
    }
  </script>
</body>
</html>`;

const SPECS_NOTE = [
  '# Release Readiness',
  '',
  'See [Launch Plan](../Launch%20Plan.md) for the milestone checklist.',
  '',
  '- Local-first plain files on disk',
  '- Automated unit, layout, E2E, and packaged smoke tests',
].join('\n');

const root = await mkdtemp(join(await realpath(tmpdir()), 'notes-demo-'));
const profile = join(root, 'profile');
const workspace = join(root, 'Launchpad');

let app;
try {
  await Promise.all([
    mkdir(profile, { recursive: true }),
    mkdir(join(workspace, 'Specs'), { recursive: true }),
    mkdir(join(workspace, 'Tools'), { recursive: true }),
  ]);

  await Promise.all([
    writeFile(join(workspace, 'Launch Plan.md'), LAUNCH_PLAN),
    writeFile(join(workspace, 'Architecture.page'), ARCHITECTURE_PAGE),
    writeFile(join(workspace, 'System Map.canvas'), SYSTEM_MAP_CANVAS),
    writeFile(join(workspace, 'Sprint.kanban'), SPRINT_KANBAN),
    writeFile(join(workspace, 'Specs', 'Release Readiness.md'), SPECS_NOTE),
    writeFile(join(workspace, 'Tools', 'Budget Meter.html'), BUDGET_METER_HTML),
  ]);

  if (FRAMES_DIR) await mkdir(FRAMES_DIR, { recursive: true });

  app = await electron.launch({
    args: ['scripts/desktop/isolated.cjs', '--bench-workspace', workspace],
    env: { ...process.env, NODE_ENV: 'production', NOTES_TEST_PROFILE: profile },
  });

  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await app.evaluate(({ BrowserWindow }, { w, h }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setContentSize(w, h);
    win.center();
  }, { w: WIN_W, h: WIN_H });

  const by = (id) => page.getByTestId(id);
  const open = (relPath) => page.locator(`.file-tree__row[data-path="${relPath}"]`).click();
  const settle = async (ms = 140) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));
    if (ms > 0) await delay(ms);
  };

  const frames = [];
  let snapIndex = 0;

  const capture = async (delayMs, label = '') => {
    await settle(40);
    const { width, height, b64, pngB64 } = await app.evaluate(async ({ BrowserWindow }, { w, h, savePng }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const img = await win.webContents.capturePage();
      const resized = img.resize({ width: w, height: h, quality: 'best' });
      const size = resized.getSize();
      return {
        width: size.width,
        height: size.height,
        b64: resized.toBitmap().toString('base64'),
        pngB64: savePng ? resized.toPNG().toString('base64') : null,
      };
    }, { w: GIF_W, h: GIF_H, savePng: Boolean(FRAMES_DIR && label) });

    if (width !== GIF_W || height !== GIF_H) {
      throw new Error(`Expected ${GIF_W}x${GIF_H} frame, got ${width}x${height}`);
    }
    frames.push({ pixels: Buffer.from(b64, 'base64'), delayMs });
    if (FRAMES_DIR && label && pngB64) {
      const name = `${String(++snapIndex).padStart(2, '0')}-${label}.png`;
      await writeFile(join(FRAMES_DIR, name), Buffer.from(pngB64, 'base64'));
    }
  };

  const setTheme = async (theme, sidebarWidth = 248) => {
    await page.evaluate(
      (patch) => window.notesApi.invoke('settings:set', patch),
      { theme, sidebarWidth, typography: { scale: 1, uiFont: null, monoFont: null } },
    );
    await page.locator(`html[data-theme="${theme}"]`).waitFor();
    await settle(120);
  };

  // Wait for workspace tree and settle cleanly in dark theme.
  await page.locator('[data-testid="tree-ready"][data-ready="true"]').waitFor();
  await setTheme('dark', 248);

  // Scene 1: Markdown live preview + live typing + Links panel
  await open('Launch Plan.md');
  await by('md-content').waitFor();
  await by('links-panel').getByText('System Map.canvas', { exact: true }).first().waitFor();
  const md = by('md-content');
  await md.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await settle(220);
  await capture(1700, '01-markdown');

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('Enter');
  await capture(180);

  // CodeMirror auto-continues `- [ ] ` after Enter on a checklist line.
  const typedLine = 'Ship **v0.1 alpha** on GitHub';
  for (let i = 0; i < typedLine.length; i += 4) {
    await page.keyboard.type(typedLine.slice(i, i + 4));
    await capture(90);
  }
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await delay(650); // let autosave finish cleanly before holding and making task
  await settle(150);
  await capture(1200, '02-markdown-typed');

  // Scene 2: Make task -> linked Kanban board
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await by('make-task').click();
  await by('task-prompt').waitFor();
  await by('task-title').fill('Ship v0.1 alpha on GitHub');
  await by('task-board').selectOption('Sprint.kanban');
  await by('task-lane').selectOption({ label: 'In Progress' });
  await capture(1100, '03-make-task');

  await by('task-submit').click();
  await by('task-created').waitFor();
  await by('task-open').click();
  await page.locator('[data-testid="kanban-card"].is-search-match').waitFor();
  await settle(220);
  await capture(2100, '04-kanban');

  const dismissToast = page.getByRole('button', { name: 'Dismiss task confirmation' });
  if (await dismissToast.isVisible()) await dismissToast.click();

  // Scene 3: OneNote-style .page Notebook with live inline HTML widget
  await open('Architecture.page');
  await by('notebook-page').waitFor();
  await page.locator('[data-testid="inline-web-frame"]').waitFor();
  await settle(450);
  await capture(2300, '05-page');

  // Scene 4: Infinite .canvas whiteboard with cards, colors & labeled connectors
  await open('System Map.canvas');
  await page.locator('[data-node-id="disk"]').waitFor();
  await page.locator('[data-node-id="plan-file"]').waitFor();
  await settle(450);
  await capture(2300, '06-canvas');

  // Scene 5: Standalone sandboxed local HTML tool
  await open('Tools');
  await page.locator('.file-tree__row[data-path="Tools/Budget Meter.html"]').waitFor();
  await open('Tools/Budget Meter.html');
  await page.locator('iframe').first().waitFor();
  await settle(450);
  await capture(2000, '07-live-html');

  // Scene 6: Notebook / Binder mode + Light theme preview
  await open('Architecture.page');
  await by('notebook-page').waitFor();
  // The mode switch shows only with both modes offered (Settings → Display).
  await page.evaluate(() => window.notesApi.invoke('settings:set', { viewModes: 'both' }));
  await by('shell-mode-toggle').click();
  await by('binder-sidebar').waitFor();
  await settle(350);
  await capture(1600, '08-notebook-dark');

  await setTheme('light', 248);
  await settle(250);
  await capture(1500, '09-notebook-light');

  // Scene 7: Back to Workspace mode + AI-native editable Copy Context Bundle
  await setTheme('dark', 248);
  await by('shell-mode-toggle').click();
  await open('Launch Plan.md');
  await by('md-content').waitFor();
  await by('open-context').click();
  await by('bundle-preview').waitFor();
  await settle(250);
  await capture(2200, '10-context-bundle');

  await page.keyboard.press('Escape');
  await settle(150);

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  const gif = encodeGif({ width: GIF_W, height: GIF_H, frames, format: 'bgra' });
  await writeFile(OUTPUT_PATH, gif);

  // Verify Chromium's built-in GIF decoder loads our output without errors.
  const dataUrl = `data:image/gif;base64,${gif.toString('base64')}`;
  const decoded = await page.evaluate((src) => new Promise((resolveImg, rejectImg) => {
    const img = new Image();
    img.onload = () => resolveImg({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => rejectImg(new Error('Chromium failed to decode generated GIF'));
    img.src = src;
  }), dataUrl);

  const totalSec = (frames.reduce((sum, f) => sum + f.delayMs, 0) / 1000).toFixed(1);
  const mb = (gif.length / (1024 * 1024)).toFixed(2);
  console.log(`OK  Wrote ${OUTPUT_PATH} (${decoded.width}x${decoded.height}, ${frames.length} frames, ${totalSec}s, ${mb} MB)`);
} finally {
  if (app) await app.close().catch(() => {});
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
