# Notes App Architecture

Authoritative description of the system as it exists today. Update this file in the same change as any architectural or routing change. It outranks `docs/VISION.md` and `BLOCK.md` (`docs/README.md`).

Implemented: `access`, `workspace-scanner`, `watcher`, `write-path`, `rich-docs`, `history`, `operation-stack`, `reference-index`, `media-protocol`, `buffer-store`, `file-tree`, `code-view`, `conflict-bar`, `history-view`, `broken-references`, `canvas-document`, `whiteboard-view`, `view-renderers`, `pane-layout`, `command-palette`, `theme-engine`, `app-shell`, `md-bridge`, `rich-editor`, `markdown-view`, `web-sandbox`, `web-view`, `terminal-host`, `terminal-view`, `text-index`, `agent-support`, `context-bundler`, `search-view`, and `links-panel`.

---

## 1. System Overview

Notes App is a single-window Electron + React + TypeScript desktop workspace over plain folders on disk. There is no database or proprietary project store for app data: notes, `.page` notebooks, `.canvas` boards, `.kanban` boards, HTML tools, and assets live as ordinary files that external editors and AI agents can read and edit concurrently.

### Shell Modes (`AppSettings.shellMode`)
- Both modes show New, Search and the current mode. `capture` uses the active file’s directory in Workspace or the selected section in Notebook. Empty panes list recently modified notes and boards. New Note and New File ask for a name before writing. Notes default to Markdown and generic names without an extension default to `.txt`.
- Both sidebars share `TreeMenu` with a New submenu. For external terminal and file manager actions, `access:openFolder` validates the workspace session and directory in main. Only main chooses launch programs and arguments.
- Header rows default to Compact. Settings controls their height, Markdown heading scale, the Markdown formatting toolbar and canvas border width. Both modes use the spacing, row and type tokens in `config/tokens.json` through `src/renderer/styles/base.css`. Headers, tabs and footers share alignment across panes. Container queries adapt to individual column widths, and `src/renderer/styles/useCompactBar.ts` moves actions into native popovers below the `compact-bar` threshold.
- `src/renderer/app-shell/ViewBoundary.tsx` isolates failed imports and editor mount errors by tab and view. An outer boundary keeps the workspace exit listener and store alive even if the shell fails. Reload always uses the normal save and recovery check.
- **Workspace mode** (`'workspace'`, default): virtualized live file tree (`FileTreeView`), recursive split panes and tabs (`PaneLayoutView`), terminal tabs (`TerminalView`), Recent Operations undo list, Links panel (`LinksPanel`), and full pane-header controls.
- **Notebook / Binder mode** (`'notebook'`): OneNote-style 2-column **Sections → Pages** binder (`BinderSidebar`, backed directly by top-level workspace folders and files) with a single focused pane, hidden tab bars/splits/IDE panels, a persistent `⚙` Settings button in the sidebar header (present in both modes), full Binder right-click menus, and a pane-header **Done** button to dismiss non-file tool views (Settings, Search, History) and return to the active page. Switching modes preserves the underlying pane layout.

### View Routing (`src/renderer/view-renderers/rules.ts`)

Every open file is rendered from `(filePath, viewMode)` over one shared `FileBuffer` per path (when `needsBuffer` is true):

| Extension / Kind | Default View | Switchable Views | Notes |
| :--- | :--- | :--- | :--- |
| `.md`, `.markdown`, `.mdx` | `markdown` (Markdown) | `code` (Text) | CodeMirror live preview over raw file text; no Rich view. `.md` files with Obsidian `kanban-plugin:` YAML frontmatter auto-open in `kanban` and offer `Kanban` alongside `Markdown` / `Text` |
| `.txt` | `code` (Text) | — | Monaco plain-text editor only (no Markdown or Rich views offered) |
| `.docx` | `rich` (Rich) | `markdown`, `media` | Read/written as Markdown via `src/main/rich-docs`; `media` shows Office preview |
| `.rtf` | `rich` (Rich) | `markdown` | Read/written as Markdown via `src/main/rich-docs` |
| `.page` | `page` (Page) | `board`, `code` | OneNote-style paper sheet over JSON Canvas 1.0 (`NotebookPageView`) |
| `.canvas` | `board` (Board) | `page`, `code` | Infinite zoomable whiteboard over JSON Canvas 1.0 (`WhiteboardView`) |
| `.kanban` | `kanban` (Kanban) | `markdown`, `code` | Obsidian-compatible plain-Markdown Kanban board (`KanbanView`, `src/shared/kanban-format`) |
| `.html`, `.htm` | `web` (Web) | `code` | Offline sandboxed `workspace-web://` iframe with live hot-reload |
| `.csv`, `.tsv`, `.psv`, `.jsonl`, `.ndjson`, `.ipynb`, `.mermaid`, `.mmd`, `.excalidraw`, `.svg`, `.obj`, `.ply`, `.geojson`, `.ics`, `.vcf`, `.eml` | `media` (Preview) | `code` | Interactive Data/Media studios over buffer (spreadsheet, notebook, diagram, 3D, etc.) |
| `.json`, `.har`, `.webmanifest` | `code` (Code) | `media` | Monaco source with switchable interactive tree/GeoJSON explorer |
| Images, video, audio, PDF, fonts, `.stl`, archives (`.zip`/`.tar`/`.gz`), Office/EPUB, `.sqlite`/`.db`, `.wasm`, binary | `media` (Preview) | — | Streamed via `canvas-file://` or inspected via read-only `write-path` IPCs |
| All other text/code files | `code` (Code) | — | Monaco editor (lazy chunk, syntax highlighting only) |

In Notebook mode, files whose default is Code retain the Code switch. For other files, `code` is hidden from the pane header view switcher for calm presentation; users can switch modes or use the Command Palette to inspect raw source.

---

## 2. Process Boundaries & Security Rules

1. **The renderer is untrusted and offline.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`. IPC handlers answer only the app window's top-level frame (`src/main/ipc.ts`). Packaged builds inject `APP_CSP` (`src/shared/security/csp.ts`): bundle scripts only, no `eval`, no network. The single network exception is a YouTube card (`https://www.youtube-nocookie.com/embed/…`).
2. **HTML pages run in a lower trust tier.** `.html` files execute only in `workspace-web://page/<token>/<file>` frames (`web-sandbox`, `web-view`): `sandbox="allow-scripts"`, opaque origin (`Origin: null`), scoped strictly to the entry file's folder (root-level `.html` files get no siblings), `WEB_PAGE_CSP` blocking network access, no popups, no navigation out (`will-frame-navigate`), and all permissions denied. Self-contained inline HTML/CSS/JS inside `.page` or `.canvas` text nodes runs under the stricter `WEB_INLINE_CSP` (zero workspace file access, zero network).
3. **Media streams only through `canvas-file://`.** `media-protocol` serves granted workspace paths with HTTP Range for images, video, audio, fonts, and PDFs only. `APP_CSP` allows `canvas-file:` in `img-src`, `media-src`, `font-src`, and `frame-src` (for Chromium's built-in PDF viewer), never `connect-src`.
4. **Window hardening (`src/main/window.ts`, `src/main/index.ts`).** Top-level navigation and child windows are blocked (`http:`, `https:`, and `mailto:` open in the system browser/mail client via `src/main/external.ts`); webviews are rejected; permissions are denied except clipboard and fullscreen (YouTube frames get fullscreen only; page frames get none).
5. **Buffers live in the renderer; disk lives in main.** The renderer never touches `fs`. Every path-taking IPC handler validates access through `access`, and every disk mutation goes through `write-path`.
6. **One `registerSchemesAsPrivileged` call**, in `src/main/schemes.ts`, covering both `canvas-file` and `workspace-web`.
7. **Main controls terminal execution.** The renderer starts, writes to, resizes, and closes terminal sessions by id; `terminal-host` chooses the shell binary, arguments, environment, and working directory.
8. **Board cards are inert until entered.** On `.canvas` boards, live cards (HTML, PDF, video, YouTube) render live down to `liveCardZoom` but ignore pointer input until entered. On `.page` sheets, embeds run live in-place with a pointer-event shield active during drags/resizes.

---

## 3. Repository Layout

| Path | Holds |
| :--- | :--- |
| `src/contracts/` | Shared TypeScript APIs, event types, and IPC channels. `src/contracts/ipc.ts` merges every block's channels and holds the runtime allowlists; compiler rejects mismatches |
| `src/main/` | Electron main bootstrap (`index.ts`, `window.ts`, `ipc.ts`, `schemes.ts`, `external.ts`, `range-response.ts`, `fs-stat.ts`, `app-data.ts`, `app-state.ts`), `workspace.ts` (wires `access`, `workspace-scanner`, `watcher`, `history`, `write-path`, `operation-stack`, `reference-index`, `text-index`, `agent-support`, `context-bundler`), `context-menu.ts` (native spellcheck/edit/Format right-click menu), `settings.ts` (app-wide settings, shell/save modes, keymaps, custom themes), `self-host.ts` (self-source discovery, architecture `.canvas` generator, self-build/reload), and main-process blocks (`src/main/<block>/`) |
| `src/preload/` | Single sandboxed preload bridge exposing `window.notesApi` (`invoke`, `on`, `send`), restricted to the allowlists in `src/contracts/ipc.ts`. Zero business logic |
| `src/renderer/` | React 19 UI and renderer blocks (`src/renderer/<block>/`). `src/renderer/ipc.ts` is the sole bridge to main. `src/renderer/generated/tokens.css` is compiled from `config/tokens.json` |
| `src/shared/` | Pure process-agnostic modules (no Electron/DOM imports): `config/` (Zod-validated accessor), `workspace-path/` (`WsPath`, `wsPathKey`, `isSafeFileName`), `tokens/` (token → CSS compiler), `security/` (CSP), `md-bridge/` (remark/mdast ↔ ProseMirror schema, block-range patcher, link extraction), `text-codec/` (BOM/EOL/binary sniff), `ignore/`, `canvas-format/` (JSON Canvas 1.0 parse/stringify), `kanban-format/` (Obsidian Markdown Kanban parser, serializer, metadata extraction & immutable board operations), `canvas-layout/` (layered/radial/grid layout, snap guides, alignment, cloning, presentation frames, templates, SVG/Markdown export), `binary-formats/` (signatures, WASM, ZIP/TAR/GZIP, Office/EPUB, 3D OBJ/STL/PLY, Mermaid/Excalidraw, tabular/JSONL/GeoJSON/ICS/VCF/EML), `pdf-pages/` (PDF page geometry parser), `references/` (fast link scanner, path rules, move rewrites), `file-kind/`, `mime/`, `keymap/`, `youtube/` |
| `config/` | `tokens.json` (visual design tokens & 6 built-in themes), `behavior.json` (all behavioral tunables & default `keymap`), `budgets.json` (performance budget targets) |
| `scripts/` | `build-electron.mjs` (esbuild bundles main, preload, md worker, text-index worker), `build-tokens.ts`, `generate-bench.ts`, `desktop/` (Playwright E2E, recovery, layout, packaged Mac verification, and demo GIF recording), `bench/` (probes & runner), `md-corpus/` (round-trip gates & report), `docs-check/` (`npm run docs:check`) |
| `eslint-rules/` | Custom lint rules forbidding hardcoded `px` (except `0px`/`1px`), raw colors, and non-zero timer delays in `src/` (shared with Stylelint) |
| `fixtures/md-corpus/` | Markdown round-trip regression corpus and `REPORT.md` |
| `bench/` | Generated benchmark workspace (gitignored) and `bench/README.md` |

Each block has a `BLOCK.md` in `src/<process>/<block>/`. Read a block's `BLOCK.md` and its contract in `src/contracts/` before modifying it.

---

## 4. Build, Packaging & Verification

- **Module format:** `"type": "module"`. Main (`dist-electron/main.cjs`), preload (`dist-electron/preload.cjs`), lazy main-process remark bundle (`dist-electron/md.cjs`), worker-thread search index (`dist-electron/text-index-worker.cjs`) and stdio MCP helper (`dist-electron/notes-mcp.cjs`) are bundled to CommonJS by `scripts/build-electron.mjs` (esbuild). Preload must remain a single file for sandboxed Electron. `text-index-worker.cjs`, `notes-mcp.cjs`, `@parcel/watcher`, and `node-pty` are listed in `asarUnpack` in `package.json`.
- **Renderer:** Bundled by Vite into `dist/` (`vite.config.mts`). The CSP `<meta>` tag is injected at build time only. Monaco, `markdown-view`, `rich-editor` (+ `md.worker.ts`), `KanbanView`, and `whiteboard-view` (`WhiteboardView` and `NotebookPageView`) are lazy code-split chunks.
- **Config validation:** `getConfig()` validates `config/behavior.json`, `config/tokens.json`, and `config/budgets.json` on first access and fails fast on missing or mistyped keys.
- **Tokens:** `npm run tokens` compiles `config/tokens.json` to `src/renderer/generated/tokens.css` (`--<group>-<key>` CSS custom properties, with the default theme emitted on `:root`).
- `npm run test:desktop` builds the app and runs Playwright against temporary Electron user and session data. `scripts/desktop/editor-recovery.mjs` covers a missing Code chunk, Page drafts, late replies and unanswered quit requests.
- `npm run test:layout` checks the two shells and split panes in Electron using a temporary profile and generated notes. It writes screenshots only when `NOTES_TEST_SCREENSHOTS` is set.
- `npm run test:packaged:mac` builds the Mac package (`npm run package:mac`) and checks the signed Mac bundle before and after two launches. It verifies the isolated profile, native file watcher, Page rename, quit and recovery. The default terminal configuration runs a short-lived test process instead of loading a login shell.
- **Verification gates:** `npm run typecheck`, `npm run lint`, `npm run docs:check`, `npm test` (Vitest), and `npm run smoke` (launches Electron with `--smoke-test` to verify page load, `window.notesApi`, and `@parcel/watcher`).
- **Packaging:** `npm run package:mac` builds an unpacked Mac app under `release/mac-arm64/`. `npm run package:win` stages the two external native dependencies from the lockfile for Windows x64, checks their prebuilt binaries and packages an NSIS installer and ZIP in `release/windows-x64/`. This leaves the host dependency tree intact.

---

## 5. Runtime Architecture & Conventions

### Paths, Filenames & Config Discipline
- Files cross every contract strictly as `WsPath` (workspace-relative POSIX, NFC-normalized, case preserved; map keys case-folded via `wsPathKey` on Windows/macOS). Absolute paths and backslashes never cross a contract.
- User-entered file/folder/page names are validated with `isSafeFileName` (`src/shared/workspace-path/index.ts`) across `BinderSidebar`, `AppShell`, `KanbanView`, and `NotebookPageView`—rejecting `< > : " / \ | ? *`, control characters, trailing dots/spaces, and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`).
- No hardcoded `px` lengths (except `0px`/`1px`), hex/rgb/hsl colors, or non-zero timer delays in `src/`; add new tunables to `config/behavior.json` + `src/shared/config/schema.ts` + `docs/VISION.md` Config Values table, or visual values to `config/tokens.json`.

### Workspace Startup, Scanning & Watching
- Opening a workspace grants the root via `access`, runs `workspace-scanner`'s fast directory listing (`scanner:getEntries`), and starts `write-path`.
- Only each pane's active tab loads alongside the tree at startup (`app:workspaceShown` fires once the tree and active text tabs paint). Main holds the open-time background pass until `app:workspaceShown` (unless `fs:move`, `ops:move`, `history:listDeleted`, or `refs:*` releases it early).
- The open-time background pass reads every text file once (concurrency 4) and streams contents to `history` (baseline seeding), `reference-index`, and `text-index` (worker thread), starts `@parcel/watcher`, and runs `reconcile` to catch changes missed before watch attach. On macOS, `watcher` loads `@parcel/watcher` lazily after preloading `node-pty` so `pty.node`'s exception-catching `Napi` wrapper wins `dyld` weak-symbol coalescing over `watcher.node`. Quit waits for watcher unsubscribe so teardown never aborts.

### Write Path, Local History, Conflicts & Save Modes
- Each workspace opening has a unique session id. Buffer saves and recovery snapshots include it. Main rejects requests from a retired session even if a new workspace contains the same path.
- After a successful in-app move, `file-tree` updates paths and folder expansion before `app-shell` retargets tabs. The same sequence runs on undo and redo. Earlier scanner replies cannot restore stale names. A failed refresh after a successful rename leaves the tab on its new path.
- The renderer groups external file activity for the current workspace session. Review state is independent of History and conflicts.
- Native Word and RTF originals start in preview. `fs:backUpDocument` verifies a separate native backup byte for byte and authorizes the original content hash for this session. Editing a copy creates a new document from converted text.
- `write-path` checks the expected modification time and, for buffer saves, a SHA-256 digest. It checks file identity, size and timestamps again before each replacement attempt, including retries. New files publish by hard link or exclusive copy. The final check and rename are separate system calls. Symlink saves preserve the link and file permissions. Folder moves, folder copies, and nested creations report created parent directories and non-ignored descendants in `onMutated` (and arm watcher self-change suppression), while case-only renames omit the delete change so case-insensitive indexes keep relocated entries.
- Local history lives in app data under `history/<workspace-id>/` (`blobs/<sha256>` + per-file `log/<sha256-of-case-folded-path>.jsonl`, plus `index.json` snapshot on clean shutdown). `access:reattach` rebinds a moved workspace folder to its previous workspace id.
- **Auto-Save vs Manual Save (`AppSettings.autoSave`, default `true`):** `buffer-store` debounces autosave (`autosaveDebounceMs`) when enabled; in Manual Save mode, edits stay dirty in memory with `Manual`, `Save` (`Mod+S` / `Mod+Alt+S`), and `Revert` controls in `PaneView`, and closing a dirty tab prompts before discarding (recording discarded drafts to History as `local-unsaved`).
- **Conflict handling:** On an unseen external disk change while dirty, `buffer-store` first snapshots unsaved text via `history:recordLocalUnsaved`, holds autosave, and shows `ConflictBar` (*Accept Disk / Keep Mine*). Repeated conflicts within `conflictFatigueWindowMs` collapse into a quiet header badge until `conflictQuietMs` elapses.
- Switch, close, reload and quit use a numbered `app:flushBeforeClose` request. The renderer pauses input and drains editor changes. `app:flushComplete` reports whether the latest edits were saved or backed up. After `closeFlushTimeoutMs`, one cancellable dialog waits for the reply and closes when it arrives. Only window close and app quit offer a separately confirmed emergency exit while no reply has arrived. A negative reply still blocks leaving. An unsuccessful transition resumes input. Recovery reminders store paths in per-workspace app state and the text stays in History.

### Undo Scopes
1. **Per-editor text undo:** CodeMirror (`MarkdownView`), Monaco (`CodeView`), ProseMirror (`RichNoteView` / `RichTextEditor`), `KanbanView` (`useBufferUndoRedo`), and `PageColumnEditor`'s local controlled-textarea undo/redo stack (`NotebookPageView`). Pane header `↶`/`↷` buttons bind to the active tab via `src/renderer/view-renderers/undo-redo.ts`.
2. **Per-document spatial undo (`canvas-document`):** Command-object undo/redo for `.canvas` and `.page` documents; clears automatically on external reload.
3. **Workspace operation stack** in Recent Operations covers moves and their link rewrites, History restores, reference repairs and linked task creation. Task undo and redo verify board contents and refuse to replace subsequent edits even when forced.

### Editors, Formatting & Native Context Menu
- **Markdown Live Preview (`markdown-view`):** Default view for `.md`/`.markdown`/`.mdx` (and entered `.md` board cards). CodeMirror 6 directly over the file's text (`commonmarkLanguage` + GFM + `WikiLink`, excluding HTML/CSS/JS language packs). Hides Markdown syntax away from the caret, edits raw characters directly, and preserves CRLF.
- `src/renderer/markdown-view/writing.ts` estimates word counts from the note text. A CodeMirror state field updates changed lines. Markdown and plain text share a footer for selection or document totals and caret position. With `showTokenCount` enabled (default), a local worker counts raw text using o200k_base after `tokenCountDebounceMs`. Tab and Shift+Tab indent and outdent lines after completion and table navigation have had priority.
- **Plain Text & Code (`code-view`):** Monaco editor (syntax highlighting only, no language servers). Sole view for `.txt` and code files; raw `Text` toggle on `.md`; raw `Code` toggle on `.html`, `.canvas`, `.page`, `.kanban`, and text-backed media files.
- Source editors load the standalone JSON tokenizer alongside Monaco's basic languages. A local worker previews formatted JSON and compact web source. The first edit or explicit Format Document applies the formatted text to the buffer. CodeMirror can open source files if Monaco fails to load.
- **Rich Note (`rich-editor`):** ProseMirror over `md-bridge` running in one dedicated Web Worker (`md.worker.ts`), used for `.docx` / `.rtf` documents (converted via `rich-docs`) and whiteboard inline text cards (`RichTextEditor`). Paints from initial parse, stays read-only until semantic gate passes (falling back to Code/Raw with banner on unrepresentable loss), patches only edited blocks/list-items/table-rows after `richSaveDebounceMs`, and holds whole-file normalization fallbacks in `NormalizationBar`.
- **Formatting bar & native right-click menu (`src/main/context-menu.ts`, `src/renderer/view-renderers/active-format.ts`):** `MarkdownView` and `RichNoteView` share `FormatToolbar`. Main installs a native Electron `context-menu` handler on `webContents` providing Chromium spellcheck suggestions, *Add to Dictionary*, standard Cut/Copy/Paste/Undo/Redo, and a **Format** submenu sent over `app:formatAction`. `active-format.ts` tracks `(handler, container)` across `MarkdownView`, `RichNoteView`, `RichTextEditor`, and `NotebookPageView`'s `PageColumnEditor`, checking `container.contains(document.activeElement)` so right-clicking Search or Title inputs never mutates a background editor.

### Whiteboards (`.canvas`), Notebook Pages (`.page`) & Kanban (`.kanban`)
- Both `.canvas` and `.page` share `canvas-document` over standard JSON Canvas 1.0 (`nodes`, `edges`) and reuse the same `FileCard` / `LinkCard` embed system, `canvas-file://` media streaming, `workspace-web://` live HTML file cards, and live self-contained inline web rendering (`inline-web.ts`, `InlineWebFrame.tsx`, `web:mountInline` with strict offline `WEB_INLINE_CSP`) whenever a text node holds internal HTML, CSS, and JS (raw document, styled/scripted HTML fragment, or fenced `html`+`css`+`js` blocks with no external `<script src>` / stylesheet links / `@import`).
- **`WhiteboardView` (`.canvas`):** Infinite pan/zoom canvas with coarse-grid culling (`cullingMarginPx`), zoom-adaptive detail (`lowDetailZoom`, `liveCardZoom`, `detailCardBudget`), `cardUpgradesPerFrame` progressive hydration, smart snap guides (`canvasSnapPx`), shapes/stickies (`x-shape`), connectors, subgraph copy/paste/Alt-clone (`canvasCloneOffsetPx`), mind-map branching, layered/radial/grid auto-layout, minimap, Deck Presentation mode (`presentationStepMs`), nested board previews, SVG/Markdown export, and Extract to Note File. Viewport persists in workspace app state (`whiteboard.viewport:<path>`).
- **`NotebookPageView` (`.page`, also switchable on `.canvas`):** 100%-scale native-scroll paper sheet with click-to-rename title, click-anywhere borderless auto-height text columns (`pageColumnWidthPx`) edited as raw plain text and rendered as Markdown only on blur (preserving single Enter line breaks and extra blank lines via `preserveLineBreaks`), auto-deletion of empty columns on blur/embed-click/drag-other/unmount, hover drag bar with snap guides, east width resize grip, live in-place embeds, interactive rendered task checkboxes (`toggleMarkdownTask`), `Ctrl/Cmd+Click` wikilinks & links, local `Mod+Z`/`Mod+Shift+Z`/`Ctrl+Y` undo/redo, VS Code-style text shortcuts (`Mod+Enter`/`Mod+Shift+Enter`, `Alt+Up/Down`, `Alt+Shift+Up/Down`, `Mod+Shift+K`, `Mod+L`, `Tab`/`Shift+Tab`), and section layout shortcuts (`Ctrl+Up/Down`, `Ctrl+Alt+Left/Right`, `Mod+Shift+L`/`Alt+Shift+F`, `Delete`).
- **`KanbanView` (`.kanban`, and `.md` with `kanban-plugin:` frontmatter):** Obsidian-compatible plain-Markdown Kanban board (`src/shared/kanban-format`) over a live `FileBuffer`, with Board/List layouts, drag-and-drop cards & lanes, `**Complete**` auto-checking lanes, WIP limits, due dates (`@{YYYY-MM-DD}`), `#tag` filters, clickable links, *New note from card*, Archive drawer, and `%% kanban:settings` JSON persistence.

### Linked tasks and context previews

`Make task` captures the active editor’s selection before opening the dialog. `refs:tasks` discovers boards and matching links from the saved workspace. `ops:addTask` checks the workspace session, board revision and list before writing one Markdown task. Its source points to a Page column ID, the Page itself or a Markdown line number. A line number can drift as the note changes.

`bundle:build` uses saved files and the supplied unsaved buffers. The task preview uses only the captured excerpt and task. The renderer normalizes line endings for the editable preview, counts the UTF-8 bytes and sends the current text to `bundle:copy` on explicit request.

### References, Full-Text Search, Live Web & Self-Hosting
- **Reference Index (`reference-index`):** Indexes `.md`, `.markdown`, `.kanban`, `.canvas`, `.page`, and `.html` links via fast scanner (`src/shared/references/scan.ts`, detaching sliced strings from full buffers); loads main-process `md-bridge` (`dist-electron/md.cjs`) lazily only for move rewrites, repairs, and Broken References confirmation. Detects external moves via size-floored, one-to-one hash tombstones (`tombstoneWindowMs`, `tombstoneMinBytes`).
- **AI agents** can use a self-contained workspace guide created from Settings. The optional [agent-support](src/main/agent-support/BLOCK.md) block serves discovery, read and write tools through a client-launched stdio helper. Main authenticates requests over a local socket or pipe and supplies workflows and action schemas on demand. Sharing starts off. Session grants cover reading, reading plus Page creation, or full document editing and linked task creation. Before saving, main checks revisions and asks the renderer whether each affected editor is clean. Draft text stays private. Writes use the normal History and index hooks. Linked tasks also use the operation stack.
- **Full-Text Search (`text-index`):** BM25 + prefix + phrase + `in:` index running off the main thread in `dist-electron/text-index-worker.cjs`. Indexes text files (including `.md`, `.txt`, `.kanban`, and code), `.canvas`/`.page` text/paths/URLs/labels, and `.html` visible text.
- **Live Web (`web-sandbox`, `web-view`):** Serves unsaved buffer overlays (`web:overlay`) ahead of disk, tracks loaded files per mount token to emit `web:changed` reloads, and forwards keymap hotkeys from inside iframes via `before-input-event` (`web:key`).
- **Theming, Keymaps & Self-Hosting (`theme-engine`, `src/main/settings.ts`, `src/main/self-host.ts`):** App-wide `settings.json` + `themes/*.json` hold 6 presets (`dark`, `light`, `obsidian`, `nord`, `solarized`, `cyberpunk`), custom token overrides, typography scale (`fontScaleRange`), sidebar width (`sidebarWidthRange`), `autoSave`, `shellMode`, and live keymap overrides (`keymap` dispatched in capture phase on window; no app menu on Windows/Linux so OS accelerators never shadow hotkeys). When the app's own source workspace is present, `SettingsView` and Command Palette expose `access:openSelfSource`, `app:generateSelfCanvas`, and `app:selfBuild` / `app:reloadRenderer`.
