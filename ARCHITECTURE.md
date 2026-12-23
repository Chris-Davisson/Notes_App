# Notes App Architecture

Notes App runs as a single-window Electron application. This page maps the window, workspace services, file formats and build outputs. The [block inventory](docs/VISION.md#block-inventory) links to each component’s contracts and tests.

Implemented: `access`, `sync`, `workspace-scanner`, `watcher`, `write-path`, `rich-docs`, `history`, `operation-stack`, `reference-index`, `media-protocol`, `buffer-store`, `file-tree`, `code-view`, `conflict-bar`, `history-view`, `broken-references`, `canvas-document`, `whiteboard-view`, `view-renderers`, `pane-layout`, `command-palette`, `theme-engine`, `app-shell`, `md-bridge`, `rich-editor`, `markdown-view`, `web-sandbox`, `web-view`, `terminal-host`, `terminal-view`, `text-index`, `agent-support`, `llm`, `context-bundler`, `search-view`, `links-panel`, and `note-view`.

---

## 1. System Overview

The workspace is a directory of ordinary files. The React renderer holds open text buffers and the pane layout. Main manages folder access, file operations, History, background services and the app profile.

### Application startup and recovery

[Main](src/main/index.ts) takes a single-instance lock for the profile. A second launch restores and focuses the existing window when present. `--smoke-test` bypasses the lock. [Window placement](src/main/window-state.ts) stores normal bounds and maximized state in `window-state.json` and fits saved bounds to the connected displays.

A renderer crash disconnects agent sharing, cancels model requests and ends terminal sessions. The first crash reloads the window automatically. A repeat within `rendererReloadWindowMs` opens a native **Reload** or **Quit** dialog. A crash bypasses the normal save check. Edits held only in renderer memory can be lost.

[Diagnostics](src/main/diagnostics.ts) writes JSON lines in `logs/diagnostics.log` under Electron user data. A write rotates an oversized log to `diagnostics.1.log`. Logged events include uncaught exceptions, unhandled rejections, renderer and child process exits, damaged profile files and worker failures.

### Profile data

| Location under `userData` | Contents and load behavior |
| --- | --- |
| `settings.json`, `themes/` | [Settings](src/main/settings.ts) validates app preferences and custom theme tokens. Invalid JSON and non-object settings fall back to Power. If the original cannot be backed up, changes stay in memory until it can be moved aside. |
| `workspaces.json` | [Access](src/main/access/index.ts) validates folder records, keeps distinct valid IDs and paths, and reopens only a matching last folder. A failed backup blocks registry writes for the session. |
| `workspace-state/`, `history/` | Workspace-specific layout, reading places, recovery paths, version logs and content blobs. |
| `sync/`, `nearby.json` | Per-workspace connection and baseline data, plus the independent Nearby preference. A sync profile that is not valid JSON, or lacks the fields its mode needs, is moved aside and reported, and sync stays off. |
| `llm.json`, `web-apps.json` | Model settings and per-page Web grants. |

[App data helpers](src/main/app-data.ts) distinguish missing files from parse and read errors. The app reports affected files and any backup names in a native notice. Backups use `<name>.corrupt-<time>-<id>` beside the original.

### Shell modes and presets

A profile with no settings or prior-use markers starts in **Notebook** with **Calm**. Settings → Display → Interface offers both modes by default. `shellModeOf` uses the selected single mode or the last choice when both are available.

| Mode | Navigation | New |
| --- | --- | --- |
| Notebook | Sections and Pages from workspace folders and files, one focused pane, Done for tools | Page in the selected section |
| Workspace | Virtualized tree with pins, tabs, splits and terminal tabs | Markdown note in the current directory |

Switching modes preserves the pane layout. Both sidebars offer Search, Settings and a New menu. File and folder actions use the current session. Narrow panes move secondary actions into popovers.

[The feature registry](src/contracts/features.ts) defines presentation groups, preset membership, creation actions, optional commands and view shortcuts. Settings → Features offers Calm, Standard and Power. Custom stores individual choices and resolves back to a named preset when all values match. Legacy profiles preserve their toolbar setting and earlier choices. Active Nearby remains visible.

The shell filters menus and palette results, keeping commands registered for shortcuts. [View visibility](src/renderer/app-shell/feature-views.ts) operates after file routing and preserves the active view, saved defaults, declared layouts and native file support. Presets have no role in parsing, saving, service activation or permissions.

### View routing

[Extension rules](src/shared/file-kind/views.ts) define the default and allowed views. [Renderer rules](src/renderer/view-renderers/rules.ts) apply content-specific choices and identify views that hold a buffer.

Views that need text share one `FileBuffer` per open path.

| Extension / Kind | Default View | Switchable Views | Notes |
| :--- | :--- | :--- | :--- |
| `.md`, `.markdown`, `.mdx` | `markdown` (Markdown) | `code` (Text), and the looks `reader` (Reader), `article` (Wiki), `docs` (Docs), `print` (Print) | CodeMirror live preview over raw file text; no Rich view. When neither a per-file nor an extension default is set, notes with `layout: article` or `layout: docs` frontmatter open in Wiki or Docs (`src/shared/article`). Obsidian `kanban-plugin:` YAML frontmatter takes precedence. These notes auto-open in `kanban` and offer `Kanban` alongside `Markdown` / `Text` |
| `.txt` | `code` (Text) | — | Plain text in Monaco with a CodeMirror fallback |
| `.docx` | `rich` (Rich) | `markdown`, `media` | Read/written as Markdown via `src/main/rich-docs`; `media` shows Office preview |
| `.rtf` | `rich` (Rich) | `markdown` | Read/written as Markdown via `src/main/rich-docs` |
| `.page` | `page` (Page) | `board`, `code` | Scrollable paper sheet over JSON Canvas 1.0 (`NotebookPageView`) |
| `.canvas` | `board` (Board) | `page`, `code` | Infinite zoomable whiteboard over JSON Canvas 1.0 (`WhiteboardView`) |
| `.kanban` | `kanban` (Kanban) | `markdown`, `code` | Obsidian-compatible plain-Markdown Kanban board (`KanbanView`, `src/shared/kanban-format`) |
| `.html`, `.htm` | `web` (Web) | `code`, and the looks | Sandboxed `workspace-web://` frame with live reload and optional grants |
| `.csv`, `.tsv`, `.psv`, `.jsonl`, `.ndjson`, `.ipynb`, `.mermaid`, `.mmd`, `.excalidraw`, `.svg`, `.obj`, `.ply`, `.geojson`, `.ics`, `.vcf`, `.eml` | `media` (Preview) | `code` | Interactive Data/Media studios over buffer (spreadsheet, notebook, diagram, 3D, etc.) |
| `.json`, `.har`, `.webmanifest` | `code` (Code) | `media` | Monaco source with switchable interactive tree/GeoJSON explorer |
| Images, video, audio, PDF, fonts, `.stl`, archives (`.zip`/`.tar`/`.gz`), Office/EPUB, `.sqlite`/`.db`, `.wasm`, binary | `media` (Preview) | — | Streamed via `canvas-file://` or inspected via read-only `write-path` IPCs. PDFs and EPUBs reopen where you left off and keep bookmarks (`reading-places.ts`) |
| All other text/code files | `code` (Code) | — | Monaco editor (lazy chunk, syntax highlighting only) |

Notebook and Workspace share a view strip. The active view remains on the strip, while inactive Print and Markdown Text views appear under More pane actions. In narrow panes and Zen mode all view choices move into this menu.

---

### Looks

A Markdown or HTML file becomes one semantic HTML tree in memory (`src/shared/note-html`), and a template places its parts (`src/renderer/note-view/templates`). Each look has its own layout and stylesheet. App components supply interactions selected by the template’s `data-tools` attribute. Docs groups code examples and disclosures at render time, preserving the original block positions. Wiki cards use the Wiki template with display-only slots. The tree is rebuilt from the current buffer and never saved. Positions are UTF-16 offsets into the complete file. The tree is drawn as React elements, and board text uses the same drawing. Reader, Wiki, Docs and Print follow the current buffer without mounting editors or registering undo handlers. Appearance and highlight anchors remain in workspace state. See [Notes as HTML templates](docs/note-templates.md).

## 2. Process boundaries

1. **Renderer settings.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`. IPC handlers answer only the app window's top-level frame (`src/main/ipc.ts`). Packaged builds inject `APP_CSP` (`src/shared/security/csp.ts`): bundle scripts only, no `eval`, no network. The renderer’s single network exception is a YouTube card (`https://www.youtube-nocookie.com/embed/…`).
2. **HTML pages and per-file permissions.** `.html` files execute only in `workspace-web://page/<token>/<file>` frames (`web-sandbox`, `web-view`): `sandbox="allow-scripts"`, opaque origin (`Origin: null`), scoped strictly to the entry file's folder (root-level `.html` files get no siblings), `WEB_PAGE_CSP` blocking direct network access, no popups, no navigation out (`will-frame-navigate`), and all permissions denied. Entry `.html` files receive a frozen `window.notes` `postMessage` SDK (`sdk.ts`, `bridge.ts`, `apps.ts`) with zero capabilities by default. Users can explicitly grant per-file Read (`folder`/`workspace`), Write (`folder`/`workspace`, routed through `write-path` + History, limited to note and data files such as `.md`, `.txt`, `.csv` and `.json`, and refusing hidden paths, build manifests and dirty buffers), and explicit `http:`/`https:` API origins (proxied through main with per-hop redirect origin validation, 2 MiB cap, and `syncTimeoutMs` timeout). Grants live in `<userData>/web-apps.json` (`0o600`, keyed by workspace, path, and entry SHA-256, plus the SHA-256 of each script or other code file the approved page loads) and automatically pause (`paused: true`) when any of those files changes other than by a save in the app's own editor. Self-contained inline HTML/CSS/JS inside `.page` or `.canvas` text nodes runs under the stricter `WEB_INLINE_CSP` (zero workspace file access, zero SDK, zero network).
3. **Media streams only through `canvas-file://`.** `media-protocol` serves granted workspace paths with HTTP Range for images, video, audio, fonts, and PDFs only. `APP_CSP` allows `canvas-file:` in `img-src`, `media-src`, `font-src`, and `frame-src` (for Chromium's built-in PDF viewer), never `connect-src`. To remember a reading place, main runs one of two fixed expressions (read the page, go to a checked page number) in the PDF viewer frame whose parent shows a `canvas-file:` PDF of the open workspace (`pdf:currentPage`, `pdf:goToPage`, `media-protocol/pdf-place.ts`); the renderer never supplies script.
4. **Window hardening (`src/main/window.ts`, `src/main/index.ts`).** Top-level navigation and child windows are blocked (`http:`, `https:`, and `mailto:` open in the system browser/mail client via `src/main/external.ts`); webviews are rejected; permissions are denied except clipboard and fullscreen (YouTube frames get fullscreen only; page frames get none).
5. **File operations.** The renderer uses IPC. Main validates workspace paths through `access` and routes document changes through `write-path`. Profile data, History and sync metadata use separate storage helpers.
6. **One `registerSchemesAsPrivileged` call**, in `src/main/schemes.ts`, covering both `canvas-file` and `workspace-web`.
7. **Main controls terminal execution.** The renderer starts, writes to, resizes, and closes terminal sessions by id; `terminal-host` chooses the shell binary, arguments, environment, and working directory.
8. **Board cards are inert until entered.** On `.canvas` boards, live cards (HTML, PDF, video, YouTube) render live down to `liveCardZoom` but ignore pointer input until entered. On `.page` sheets, embeds run live in-place with a pointer-event shield active during drags/resizes.

---

## 3. Repository layout

| Path | Holds |
| :--- | :--- |
| `src/contracts/` | Shared TypeScript APIs, event types, and IPC channels. `src/contracts/ipc.ts` merges every block's channels and holds the runtime allowlists; compiler rejects mismatches |
| `src/main/` | Electron startup, window placement, diagnostics, settings, IPC, protocols and workspace services. [Workspace composition](src/main/workspace.ts) connects the scanner, watcher, indexes, History, sync, agent access and file operations. |
| `src/preload/` | Single sandboxed preload bridge exposing `window.notesApi` (`invoke`, `on`, `send`), restricted to the allowlists in `src/contracts/ipc.ts`. Zero business logic |
| `src/renderer/` | React 19 UI and renderer blocks (`src/renderer/<block>/`). `src/renderer/ipc.ts` is the sole bridge to main. `src/renderer/generated/tokens.css` is compiled from `config/tokens.json` |
| `src/shared/` | Pure process-agnostic modules (no Electron/DOM imports): `config/` (Zod-validated accessor), `workspace-path/` (`WsPath`, `wsPathKey`, `isSafeFileName`), `tokens/` (token → CSS compiler), `security/` (CSP), `md-bridge/` (remark/mdast ↔ ProseMirror schema, block-range patcher, link extraction), `text-codec/` (BOM/EOL/binary sniff), `ignore/`, `canvas-format/` (JSON Canvas 1.0 parse/stringify), `kanban-format/` (Obsidian Markdown Kanban parser, serializer, metadata extraction & immutable board operations), `canvas-layout/` (layered/radial/grid layout, snap guides, alignment, cloning, presentation frames, templates, SVG/Markdown export), `binary-formats/` (signatures, WASM, ZIP/TAR/GZIP, Office/EPUB, 3D OBJ/STL/PLY, Mermaid/Excalidraw, tabular/JSONL/GeoJSON/ICS/VCF/EML), `pdf-pages/` (PDF page geometry parser), `references/` (fast link scanner, path rules, move rewrites), `file-kind/`, `mime/`, `keymap/`, `youtube/` |
| `config/` | `tokens.json` (visual design tokens & 6 built-in themes), `behavior.json` (all behavioral tunables & default `keymap`), `budgets.json` (performance budget targets) |
| `scripts/` | `build-electron.mjs` (esbuild bundles main, preload, Markdown helpers, search and inspection workers, and the MCP helper), `build-tokens.ts`, `generate-bench.ts`, `desktop/` (Playwright E2E, recovery, layout, packaged Mac verification, and demo GIF recording), `bench/` (probes & runner), `md-corpus/` (round-trip gates & report), `docs-check/` (`npm run docs:check`) |
| `eslint-rules/` | Custom lint rules forbidding hardcoded `px` (except `0px`/`1px`), raw colors, and non-zero timer delays in `src/` (shared with Stylelint) |
| `fixtures/md-corpus/` | Markdown round-trip regression corpus and `REPORT.md` |
| `bench/` | Generated benchmark workspace (gitignored) and `bench/README.md` |

Each block has a `BLOCK.md` in `src/<process>/<block>/`. The [inventory](docs/VISION.md#block-inventory) groups the blocks by source location.

---

## 4. Build, Packaging & Verification

- **Module format:** `"type": "module"`. Main (`dist-electron/main.cjs`), preload (`dist-electron/preload.cjs`), lazy main-process remark bundle (`dist-electron/md.cjs`), search and inspection workers (`dist-electron/text-index-worker.cjs` and `dist-electron/inspect-worker.cjs`) and stdio MCP helper (`dist-electron/notes-mcp.cjs`) are bundled to CommonJS by `scripts/build-electron.mjs` (esbuild). Preload is a single file. `text-index-worker.cjs`, `inspect-worker.cjs`, `notes-mcp.cjs`, `@parcel/watcher`, and `node-pty` are listed in `asarUnpack` in `package.json`.
- **Renderer:** Bundled by Vite into `dist/` (`vite.config.mts`). The CSP `<meta>` tag is injected at build time only. Monaco, `markdown-view`, `rich-editor` (+ `md.worker.ts`), `KanbanView`, and `whiteboard-view` (`WhiteboardView` and `NotebookPageView`) are lazy code-split chunks.
- **Config validation:** `getConfig()` validates `config/behavior.json`, `config/tokens.json`, and `config/budgets.json` on first access and fails fast on missing or mistyped keys.
- **Tokens:** `npm run tokens` compiles `config/tokens.json` to `src/renderer/generated/tokens.css` (`--<group>-<key>` CSS custom properties, with the default theme emitted on `:root`).
- `npm run test:desktop` builds the app and runs Playwright against temporary Electron user and session data. `scripts/desktop/editor-recovery.mjs` covers a missing Code chunk, Page drafts, late replies and unanswered quit requests. `scripts/desktop/crash-recovery.mjs` crashes the renderer and checks the notices, reload, quit and log entries.
- `npm run test:layout` checks the two shells and split panes in Electron using a temporary profile and generated notes. It writes screenshots only when `NOTES_TEST_SCREENSHOTS` is set.
- `npm run test:packaged:mac` builds the Mac package (`npm run package:mac`) and checks the signed Mac bundle before and after two launches. It verifies the isolated profile, Calm and Notebook defaults, hidden Self-Edit commands, inspection worker, native file watcher, Page rename, quit and draft recovery. The default terminal configuration runs a short-lived test process instead of loading a login shell.
- **Verification gates:** `npm run typecheck`, `npm run lint`, `npm run docs:check`, `npm test` (Vitest), and `npm run smoke` (launches Electron with `--smoke-test` to verify page load, `window.notesApi`, and `@parcel/watcher`).
- **Packaging:** `npm run package:mac` builds an unpacked Mac app under `release/mac-arm64/`. `npm run package:win` stages the two external native dependencies from the lockfile for Windows x64, checks their prebuilt binaries and packages an NSIS installer and ZIP in `release/windows-x64/`. This leaves the host dependency tree intact.

---

## 5. Runtime Architecture & Conventions

### Paths, filenames and configuration
- Workspace document paths use `WsPath` (workspace-relative POSIX, NFC-normalized, case preserved; map keys case-folded via `wsPathKey` on Windows/macOS).
- User-entered file/folder/page names are validated with `isSafeFileName` (`src/shared/workspace-path/index.ts`) across `BinderSidebar`, `AppShell`, `KanbanView`, and `NotebookPageView`—rejecting `< > : " / \ | ? *`, control characters, trailing dots/spaces, and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`, `LPT1`–`9`).
- Custom lint rules check pixel lengths, colors and timer delays. [Configuration](docs/VISION.md#1-configuration) lists the settings and their values.

### Workspace startup and recovery

1. `access` opens a folder and assigns a session ID. `workspace-scanner` lists entries while the renderer loads each pane’s active tab.
2. The watcher subscribes after the listing. On macOS the native module loader preloads `node-pty` before `@parcel/watcher`. Shutdown waits for the watcher to unsubscribe.
3. `app:workspaceShown` releases the content pass after the tree and active text tabs paint. Operations that require the indexes can release it earlier. Four concurrent readers feed eligible text to History, the reference index and the search worker.
4. A second listing reconciles changes missed at startup. A subscription error or a failed event batch starts a bounded resubscription sequence. After reconnecting, the scanner skips paths changed during the walk and retains entries in unreadable subtrees. A failed watcher exposes **Retry** in the workspace.
5. When a search worker fails, pending searches return an indexing or unavailable result. A replacement worker walks the workspace. After the retry limit, Search offers **Retry**. Closing settles pending queries, snippets and startup waiters, and cancels further restarts.

### File inspection

[Inspection](src/main/write-path/inspect.ts) starts a separate worker for each PDF page-size request, archive listing or extraction, and SQLite inspection or query. The queue limits live workers, including workers still exiting after a timeout. The caller receives the timeout result immediately.

[The worker](src/main/write-path/inspect-core.ts) checks the input file size before opening it. Decompression uses a shared byte allowance per request. Archive listings return the configured number of entries and the full count. SQLite opens read-only, caps row counts and reads query rows through an iterator with one extra row to detect truncation. PDF viewing uses the separate media protocol.

### Write Path, Local History, Conflicts & Save Modes
- Each workspace opening has a unique session id. Buffer saves and recovery snapshots include it. Main rejects requests from a retired session even if a new workspace contains the same path.
- After a successful in-app move, `file-tree` updates paths, folder expansion, manual order and pins before `app-shell` retargets tabs and moves PDF/EPUB reading places. The same sequence runs on undo and redo. Earlier scanner replies cannot restore stale names. A failed refresh after a successful rename leaves the tab on its new path.
- The renderer groups external file activity for the current workspace session. Review state is independent of History and conflicts.
- Native Word and RTF originals start in preview. `fs:backUpDocument` verifies a separate native backup byte for byte and authorizes the original content hash for this session. Editing a copy creates a new document from converted text.
- `write-path` checks the expected modification time and, for buffer saves, a SHA-256 digest. It checks file identity, size and timestamps again before each replacement attempt, including retries. New files publish by hard link or exclusive copy. The final check and rename are separate system calls. Symlink saves preserve the link and file permissions. Folder moves, folder copies, and nested creations report created parent directories and non-ignored descendants in `onMutated` (and arm watcher self-change suppression), while case-only renames omit the delete change so case-insensitive indexes keep relocated entries.
- **Workspace sync** (`src/main/sync/`) is opt-in through Settings → Sync. A private profile file under `sync/<workspace-id>.json` stores the connection and last shared file hashes. The hidden `.notes-sync.json` marker contains only an identity and format metadata. A marker alone never starts sharing. Main owns network connections, the cloud folder picker, sync metadata and the session lifetime. The renderer uses `sync:status`, `sync:action`, `sync:clone` and `sync:changed`. Clone downloads into an exclusively created subfolder through the normal workspace switch and save checks. Linking an existing workspace requires a native confirmation. A paired client compares its workspace to the main computer over TLS with a shared pairing key. Cloud mode uses a second local folder granted by the native picker. Both use the same three-way comparison and guarded `write-path` file operations. Inbound changes feed the scanner, History, indexes and renderer through the external-change path. Only setup and manual requests exchange files. The main computer listens while the workspace is open unless the user pauses listening. Each manual pull, push or two-way sync discovers the paired listener with an authenticated multicast query and falls back to the saved address. One-way transfers skip simultaneous edits and retain the last shared baseline for pending files. Clients never poll or retry in the background.
- **Nearby** (`src/main/sync/nearby.ts`, `src/main/sync/nearby-ipc.ts`) is an independent opt-in transfer service. Main stores a boolean preference in `nearby.json`, discovers devices with local IPv4 multicast and derives TLS keys from temporary device keys. Opening the panel or refreshing triggers discovery. Each transfer has native send and receive prompts. The receiver selects a new file path or consents to copying text. Closing the window or turning Nearby off stops the service.
- Local history lives in app data under `history/<workspace-id>/` (`blobs/<sha256>` + per-file `log/<sha256-of-case-folded-path>.jsonl`, plus `index.json` snapshot on clean shutdown). `access:reattach` rebinds a moved workspace folder to its previous workspace id.
- **Auto-Save vs Manual Save (`AppSettings.autoSave`, default `true`):** Each edit restarts the `autosaveDebounceMs` timer. The delay sets the required pause in typing. In Manual Save mode, edits stay dirty in memory with `Manual`, `Save` (`Mod+S` / `Mod+Alt+S`), and `Revert` controls in `PaneView`, and closing a dirty tab prompts before discarding (recording discarded drafts to History as `local-unsaved`).
- **Conflict handling:** On an unseen external disk change while dirty, `buffer-store` first snapshots unsaved text via `history:recordLocalUnsaved`, holds autosave, and shows `ConflictBar` (*Accept Disk / Keep Mine*). Repeated conflicts within `conflictFatigueWindowMs` collapse into a quiet header badge until `conflictQuietMs` elapses.
- Switch, close, reload and quit use a numbered `app:flushBeforeClose` request. The renderer pauses input and drains editor changes. `app:flushComplete` reports whether the latest edits were saved or backed up. After `closeFlushTimeoutMs`, one cancellable dialog waits for the reply and closes when it arrives. Only window close and app quit offer a separately confirmed emergency exit while no reply has arrived. A negative reply still blocks leaving. An unsuccessful transition resumes input. Recovery reminders store paths in per-workspace app state and the text stays in History.

### Undo Scopes

`buffer-store/editor-history.ts` tracks the estimated size of mounted stacks and cached snapshots in one workspace budget. Inactive snapshots are evicted first, followed by the least recently updated mounted stacks. Disk History records distinct saves and recovery copies in append-only version entries, with shared blobs and oldest-first eviction of unprotected entries.

An active editable file tab handles Undo and Redo while its tab label has focus. Markdown and Text views keep separate histories. Split panes using the same view share edit history for the same path and text while keeping separate selections. Selecting an editable file in the file tree keeps arrow navigation in the tree while routing pane buttons, keyboard shortcuts and the native Edit menu to the displayed file. Starting a file operation returns Undo and Redo to the tree.

1. **Per-editor text undo:** CodeMirror (`MarkdownView`), Monaco (`CodeView`), ProseMirror (`RichNoteView` / `RichTextEditor`), `KanbanView` (`useBufferUndoRedo`), and `PageColumnEditor`'s local controlled-textarea undo/redo stack (`NotebookPageView`). Pane header `↶`/`↷` buttons bind to the active tab via `src/renderer/view-renderers/undo-redo.ts`.
2. **Per-document spatial undo (`canvas-document`):** Command-object undo/redo for `.canvas` and `.page` documents; clears automatically on external reload.
3. **Workspace operation stack** in Recent Operations covers moves and their link rewrites, History restores, reference repairs and linked task creation. Task undo and redo verify board contents and refuse to replace subsequent edits even when forced.

### Editors, Formatting & Native Context Menu
- **Markdown Live Preview (`markdown-view`):** Default view for `.md`/`.markdown`/`.mdx` (and entered `.md` board cards). CodeMirror 6 directly over the file's text (`commonmarkLanguage` + GFM + `WikiLink`, excluding HTML/CSS/JS language packs). Hides Markdown syntax away from the caret, edits raw characters directly, and preserves CRLF. Frontmatter shows as a Properties form (typed fields, list chips, Add property) whose edits rewrite only the changed property's lines; *Edit as text* shows the YAML. With `formatTables` on, a GFM table is lined up in the file when the caret leaves it.
- `src/renderer/markdown-view/writing.ts` estimates word counts from the note text. A CodeMirror state field updates changed lines. Markdown and plain text share a footer for selection or document totals and caret position. Word count, token count and Ln/Col each follow Settings → Display (`showWordCount`, `showTokenCount`, `showCursorPosition`); with all three off the footer is removed. A local worker counts tokens in raw text using o200k_base after `tokenCountDebounceMs`. Tab and Shift+Tab indent and outdent lines after completion and table navigation have had priority.
- **Plain Text & Code (`code-view`)** uses Monaco for `.txt` and code files. The raw view is labeled `Text` on `.md` and `Code` on `.html`, `.canvas`, `.page`, `.kanban`, and text-backed media files.
- Source editors load the standalone JSON tokenizer alongside Monaco's basic languages. A local worker previews formatted JSON and compact web source. The first edit or explicit Format Document applies the formatted text to the buffer. CodeMirror takes over editing source files, Markdown Text and HTML Code if Monaco fails to load or renders no lines at the first visible layout. HTML Web and Code share a buffer so previewing a draft preserves unsaved edits.
- **Rich Note (`rich-editor`):** ProseMirror over `md-bridge` running in one dedicated Web Worker (`md.worker.ts`), used for `.docx` / `.rtf` documents (converted via `rich-docs`) and whiteboard inline text cards (`RichTextEditor`). Paints from initial parse, stays read-only until semantic gate passes (falling back to Code/Raw with banner on unrepresentable loss), patches only edited blocks/list-items/table-rows after `richSaveDebounceMs`, and holds whole-file normalization fallbacks in `NormalizationBar`.
- **Formatting bar & native right-click menu (`src/main/context-menu.ts`, `src/renderer/view-renderers/active-format.ts`):** `MarkdownView` and `RichNoteView` share `FormatToolbar`. Main installs a native Electron `context-menu` handler on `webContents` providing Chromium spellcheck suggestions, *Add to Dictionary*, standard Cut/Copy/Paste/Undo/Redo, a **Format** submenu sent over `app:formatAction`, and an **AI Tasks** submenu when tasks have a configured model. `active-format.ts` tracks `(handler, container)` across `MarkdownView`, `RichNoteView`, `RichTextEditor`, and `NotebookPageView`'s `PageColumnEditor`, checking `container.contains(document.activeElement)` so right-clicking Search or Title inputs never mutates a background editor.

### Whiteboards (`.canvas`), Notebook Pages (`.page`) & Kanban (`.kanban`)
- Both `.canvas` and `.page` share `canvas-document` over standard JSON Canvas 1.0 (`nodes`, `edges`) and reuse the same `FileCard` / `LinkCard` embed system, `canvas-file://` media streaming, `workspace-web://` live HTML file cards, and live self-contained inline web rendering (`inline-web.ts`, `InlineWebFrame.tsx`, `web:mountInline` with strict offline `WEB_INLINE_CSP`) whenever a text node holds internal HTML, CSS, and JS (raw document, styled/scripted HTML fragment, or fenced `html`+`css`+`js` blocks with no external `<script src>` / stylesheet links / `@import`).
- **`WhiteboardView` (`.canvas`):** Infinite pan/zoom canvas with coarse-grid culling (`cullingMarginPx`), zoom-adaptive detail (`lowDetailZoom`, `liveCardZoom`, `detailCardBudget`), `cardUpgradesPerFrame` progressive hydration, smart snap guides (`canvasSnapPx`), shapes/stickies (`x-shape`), connectors, subgraph copy/paste/Alt-clone (`canvasCloneOffsetPx`), mind-map branching, layered/radial/grid auto-layout, minimap, Deck Presentation mode (`presentationStepMs`), nested board previews, SVG/Markdown export, and Extract to Note File. Viewport persists in workspace app state (`whiteboard.viewport:<path>`).
- **`NotebookPageView` (`.page`, also switchable on `.canvas`):** 100%-scale native-scroll paper sheet with click-to-rename title, click-anywhere borderless auto-height text columns (`pageColumnWidthPx`) edited as raw plain text and rendered as Markdown only on blur (preserving single Enter line breaks and extra blank lines via `preserveLineBreaks`), auto-deletion of empty columns on blur/embed-click/drag-other/unmount, hover drag bar with snap guides, east width resize grip, live in-place embeds, interactive rendered task checkboxes (`toggleMarkdownTask`), `Ctrl/Cmd+Click` wikilinks & links, local `Mod+Z`/`Mod+Shift+Z`/`Ctrl+Y` undo/redo, VS Code-style text shortcuts (`Mod+Enter`/`Mod+Shift+Enter`, `Alt+Up/Down`, `Alt+Shift+Up/Down`, `Mod+Shift+K`, `Mod+L`, `Tab`/`Shift+Tab`), and section layout shortcuts (`Ctrl+Up/Down`, `Ctrl+Alt+Left/Right`, `Mod+Shift+L`/`Alt+Shift+F`, `Delete`).
- **`KanbanView` (`.kanban`, and `.md` with `kanban-plugin:` frontmatter):** Obsidian-compatible plain-Markdown Kanban board (`src/shared/kanban-format`) over a live `FileBuffer`, with Board/List layouts, drag-and-drop cards & lanes, `**Complete**` auto-checking lanes, WIP limits, due dates (`@{YYYY-MM-DD}`), `#tag` filters, clickable links, *New note from card*, Archive drawer, and `%% kanban:settings` JSON persistence.

- **Note cards as articles:** on both `.canvas` and `.page`, a Markdown file card shows its note as a wiki article (note-view's `NoteCard`, passed in as `renderArticle`) when the note has `layout: article` or the card's **Wiki** switch is on (`x-view` on the node). Entering the card edits the note in Markdown.

### Linked tasks and context previews

`Make task` captures the active editor’s selection before opening the dialog. `refs:tasks` discovers boards and matching links from the saved workspace. `ops:addTask` checks the workspace session, board revision and list before writing one Markdown task. Its source points to a Page column ID, the Page itself or a Markdown line number. A line number can drift as the note changes.

`bundle:build` uses saved files and the supplied unsaved buffers. The task preview uses only the captured excerpt and task. The renderer normalizes line endings for the editable preview, counts the UTF-8 bytes and sends the current text to `bundle:copy` on explicit request.

### References, Full-Text Search, Live Web & Self-Hosting
- **Reference Index (`reference-index`):** Indexes `.md`, `.markdown`, `.mdx`, `.kanban`, `.canvas`, `.page`, `.html` and `.htm` links via fast scanner (`src/shared/references/scan.ts`, detaching sliced strings from full buffers); loads main-process `md-bridge` (`dist-electron/md.cjs`) lazily only for move rewrites, repairs, and Broken References confirmation. Detects external moves via size-floored, one-to-one hash tombstones (`tombstoneWindowMs`, `tombstoneMinBytes`).
- **AI agents** can use a self-contained workspace guide created from Settings → General → AI agents. The guide and the wiki workflow explain wiki articles (`layout: article`), which `preview_article` and `create_article` write with checked links. The optional [agent-support](src/main/agent-support/BLOCK.md) block serves discovery, read and write tools through a client-launched stdio helper. Main authenticates requests over a local socket or pipe and supplies workflows and action schemas on demand. Sharing starts off. Session grants cover reading, reading plus Page creation, or full document editing and linked task creation. Before saving, main checks revisions and asks the renderer whether each affected editor is clean. Draft text stays private. Writes use the normal History and index hooks. Linked tasks also use the operation stack.
- **Local LLM API & reusable tasks (`llm`, `src/main/llm/BLOCK.md`, `src/shared/llm/`):** Settings → **AI** connects an Ollama or OpenAI-compatible endpoint (`llm.json` in app data, `0o600`, raw API key never exposed to the renderer) and manages reusable prompt tasks (Generate Icon SVG, Generate Animated SVG, Write Summary, Suggest Tags, Draft Key Takeaways, Polish Selection, and custom user tasks). The native and Article context menus filter tasks through `tasksWithModel`. A task can use its own model or the configured default. Model requests run in main with `llmTimeoutMs`, a 2 MiB response cap, and cancellation (`llm:cancel`). Generated SVGs are sanitized (`src/shared/llm/svg.ts`), filed by article under a configurable workspace base folder (default `assets/svg/<article>/`) through `write-path`, and inserted via relative links directly into the targeted article part (infobox frontmatter or right-clicked section/paragraph) or active Markdown editor buffer via right-click menus or the Command Palette.
- **Full-Text Search (`text-index`):** BM25 + prefix + phrase + `in:` index running off the main thread in `dist-electron/text-index-worker.cjs`. Indexes text files (including `.md`, `.txt`, `.kanban`, and code), `.canvas`/`.page` text/paths/URLs/labels, and `.html` visible text.
- **Live Web (`web-sandbox`, `web-view`):** Serves unsaved buffer overlays (`web:overlay`) ahead of disk, tracks loaded files per mount token to emit `web:changed` reloads, and forwards keymap hotkeys from inside iframes via `before-input-event` (`web:key`).
- **Opening preferences.** `src/shared/file-kind/views.ts` defines supported views and validates `defaultViews` per lowercase extension. New notes open for editing. Direct opens honor user defaults, while restored tabs retain their chosen views. Audio and video playback are separate opt-ins for direct opens. Only Manual mode shows and applies the tree lock. Its grips send a separate reorder-only payload.
- **Update check.** Settings invokes `app:checkUpdate` on demand. Main reads the fixed public GitHub tag endpoint with a timeout and no redirects. It returns installed and published commit IDs and matching download options. The renderer never selects a request URL. Downloads open in the system browser and installation stays manual.
- **Theming, Keymaps & Self-Hosting (`theme-engine`, `src/main/settings.ts`, `src/main/self-host.ts`):** App-wide `settings.json` + `themes/*.json` hold 6 presets (`dark`, `light`, `obsidian`, `nord`, `solarized`, `cyberpunk`), custom token overrides, typography scale (`fontScaleRange`), sidebar width (`sidebarWidthRange`), `autoSave`, `viewModes` and `shellMode`, optional interface parts, file tree preferences (`treeSort`, icons, extensions, hidden files), `formatTables`, `historyLimits` (budgets for saved versions, editor undo, Recent Operations, Trash snapshots and External changes), and live keymap overrides (`keymap` dispatched in capture phase on window; no app menu on Windows/Linux so OS accelerators never shadow hotkeys). `SettingsView` offers **Display** (themes, Interface, file tree, typography), **General** (saving and editing, this workspace, history limits, default views, playback, updates, AI agents, keyboard shortcuts, plus self-hosting when app source is present), **AI** (local Ollama / OpenAI-compatible LLM connection and reusable tasks), and **Sync** (per-workspace pairing or cloud folder). When the app's own source workspace is present (never in a packaged app), `SettingsView` and Command Palette expose `access:openSelfSource`, `app:generateSelfCanvas`, and `app:selfBuild` / `app:reloadRenderer`.
