# Notes App Vision & Design Principles

Prescriptive design principles, non-goals, reference tables (Performance Budget, Config Values, Block Inventory), and architectural invariants for **Notes App**, a local-first, AI-native **Note-Taking, Notebook, Whiteboard & Interactive Workspace**.

> **For current system-as-is architecture, start at [`ARCHITECTURE.md`](../ARCHITECTURE.md).** Landed code, `src/contracts/`, `config/`, and `ARCHITECTURE.md` outrank this document (see [`docs/README.md`](README.md)).

Notes App is a standalone application separate from **StrataCanvas** (`graph_app`). It does not migrate StrataCanvas projects, read its files, or share state with it.

---

## 1. Core Goals & Non-Negotiables

1. **Notes First, AI-Ready Always:** One place for all project and work notes, editable inside this app or any external editor/CLI, designed from day one to feed cleanly into LLMs and let AI agents co-edit the folder.
2. **Never Force Raw Markdown on the Reader:** Plain files on disk, formatted presentation on screen. Keep `.md` compatibility because tools and LLMs speak it, **but never force raw `#` / `**` markup on readers or clunky Source/Preview split-brains**. `.md` files open directly in the source-first CodeMirror **Markdown** live-preview editor (hiding syntax away from the caret while editing raw characters directly, with a one-click toggle to raw **Text** — never ProseMirror Rich), `.txt` files render strictly as plain text, `.docx`/`.rtf` open in the ProseMirror **Rich** editor via `rich-docs`, `.page` files give a OneNote-style freeform paper sheet whose columns render formatted Markdown when blurred, and `.kanban` (plus Obsidian `kanban-plugin:` `.md`) open as Kanban boards.
3. **First-Class Live HTML, CSS, and JS:** Render real interactive web pages, mini-tools, and visualizations natively—both standalone `.html` files and self-contained inline HTML/CSS/JS cards on `.page` and `.canvas`. On whiteboards, web pages, PDFs, and videos run live down to `liveCardZoom`, taking input only when entered. Boards hold a handful of live cards, not hundreds. Every page runs sandboxed to its own folder (or with zero file access for inline snippets), with no network access.
4. **Feels Like a Tool, Not a Web Page:** The app answers the moment you touch it and never makes you wait to start thinking. Typing, panning, and opening files are sacred: nothing (autosave, indexing, watching, live cards) is allowed to get between your hand and the screen. A feature that makes the app feel heavier is not finished, however complete it is. When two designs work, pick the one that keeps the main thread free. "Feel" is judged against the Performance Budget below, and a missed budget is a bug.
5. **Modular Viewports & Deep Customization:** Decouple the *display pane* from the *underlying file* so multiple panes and splits in Workspace mode can show different files—or different views of the same file—at once, while Notebook mode turns the same folder into a focused 2-column binder, paired with token-based theming and live keymap customization.
6. **Simple, Complete File Operations:** Full create, move, rename, update, delete (to OS Trash), and copy/duplicate directly from the workspace file tree—no SSH, cloud sync daemons, or bloated automation pipelines.
7. **Live File Tree:** Unrestricted folder hierarchy that updates automatically when external tools or LLMs add, move, or edit files.
8. **Plain-File Storage & Relationships (No SQLite App Store):** Store notes, pages, whiteboards, Kanban boards, and links in plain human- and AI-readable files that preserve relationships on disk without locking anything inside SQLite or binary blobs.
9. **Single Source of Truth, Trusted Edits:** Single-user + local AI agents. No multiplayer CRDTs, no read-only lock hoops on external files, and no over-engineered diff/merge knots—files on disk are trusted truth. Two rules replace the lock: writes require an edit or an explicitly enabled operation such as sync, and the app checks for intervening disk changes before overwriting.
10. **AI-Readable Spatial Boards & Pages:** `.canvas` whiteboards and `.page` notebooks supporting notes, workspace files, live web pages, PDFs, images, labeled arrows, sections, shapes, and colors, stored in clean JSON Canvas 1.0 that an LLM can both read and generate.

**Non-Goals:** Agents working on this app do not build any of the following, and treat a design that drifts toward them as wrong:
- **A hosted storage service.** Sync is optional per workspace. The user supplies a main computer or a locally available provider folder. Files stay usable offline.
- **Mobile or web versions.** Desktop Electron only.
- **Multi-user collaboration.** No CRDTs, presence, sharing, or accounts.
- **A plugin system or marketplace.** Extensibility comes from building blocks and open file formats, not third-party code loaded at runtime.
- **A database for app storage.** No SQLite or embedded store for Notes App's own data, indexes, or workspace metadata. Notes, `.page` notebooks, `.canvas` boards, `.kanban` boards, and history use plain files and JSONL logs. (Data/Media View includes a read-only viewer for user `.sqlite`/`.db` files that happen to live in a workspace.)
- **An IDE.** Monaco is for editing files. No debugger, general-purpose project build runner, or language-server integration. A plain terminal tab is built in (a shell in the workspace folder, nothing wired to it), and self-hosting exposes check/build/reload only for Notes App's own repository.
- **Multiple OS windows.** One app window. Buffers live in the renderer, so a second window would split them; revisit only by first moving buffer authority to the main process.
- **StrataCanvas import.** Notes App does not read `.stratacanvas.project.json` or any other StrataCanvas state.
- **Browsing live external websites.** Web content is local HTML in the workspace (or inline HTML on boards/pages). Links to external sites open in the system browser.
- **Built-in AI chat, model hosting or an always-on API.** Direct file access and Context Bundles work independently. Users can opt into a local MCP connection for the active workspace session. Access starts read-only and can extend to new Pages or to editing saved notes, Pages and canvases and adding linked tasks. Clients discover action details as needed.

**Design Philosophy: Building Blocks**

The app is assembled from building blocks. Every feature is one block, or a composition of existing blocks.

- **One block, one job.** A block (file tree, buffer store, watcher, history, pane layout, a view renderer, the web sandbox, the reference index) has a single responsibility and owns its own state. If describing a block needs the word "and," it is two blocks.
- **Blocks talk only through contracts.** A contract is the block's typed API, its events, and its IPC channels. No block imports another block's internals or reads another block's state directly.
- **Every block has a short definition file** (`BLOCK.md` in the block's source folder): purpose, contract, dependencies, the Performance Budget rows it is responsible for, and its tests. An agent working on a block reads that file and the contracts it uses, not the entire repo. A `BLOCK.md` cites config keys and budget row names, never numeric values — values live in `config/` and this document, so numbers never drift between copies.
- **Contracts are written before code.** All contracts live in `src/contracts/` as TypeScript types and IPC channel definitions shared by main and renderer. Define the contract before implementing a block, and do not add speculative contracts for unbuilt features.
- **Document precedence.** When documents disagree, the winner is, in order: landed code, `src/contracts/`, and `config/` — then `ARCHITECTURE.md` — then this document — then any `BLOCK.md`. Update affected contracts and docs in the same change. Tuning a value in `config/` needs no doc change unless keys are added or removed. An agent that finds a contradiction stops and resolves or reports it instead of guessing.
- **Find before inventing.** When a block needs a contract, data shape, or algorithm, search in this order and use the first that fits:
  1. An existing contract in `src/contracts/`.
  2. An established standard (JSON Canvas, CommonMark, mdast, CSS custom properties, the Electron API).
  3. Existing code in this repo (`src/shared/` and existing blocks).
  4. A maintained library that does only what is needed—avoid dependencies that mostly cover features the app will not use. If the needed part is small, write it directly.
  5. Only then design a new abstraction, add its contract to `src/contracts/`, and document why nothing existing fit.
- **Nothing visual or tunable is hardcoded.** Sizes, spacing, colors, fonts, radii, shadows, z-order, animation timing, zoom thresholds, culling margins, debounce intervals, size limits, retention windows, and budget targets all come from config:
  - `config/tokens.json` holds visual design tokens and the 6 built-in themes (`dark`, `light`, `obsidian`, `nord`, `solarized`, `cyberpunk`). It compiles to `src/renderer/generated/tokens.css`, and every style references a token. Custom themes are token overrides.
  - Align navigation, tabs, pane headers and writing controls to the same spacing scale. Give file lists and writing room to breathe. At small widths, group secondary actions in keyboard-accessible menus and keep the primary action visible.
  - `config/behavior.json` holds behavioral values (autosave debounce, culling margin, zoom thresholds, text size limit, history retention, tombstone window, default keymap, etc.).
  - `config/budgets.json` holds the Performance Budget gates read by `npm run bench`.
  - Code reads config through `src/shared/config`. Custom ESLint and Stylelint rules (`eslint-rules/`) reject hardcoded pixel lengths other than `0px` and `1px`, raw hex/`rgb()`/`hsl()` colors, and non-zero numeric timer delays in `src/`. Tests, `scripts/`, `bench/`, and `fixtures/` are exempt.
  - User data is not config: a card's position and size belong to the `.canvas`/`.page` file; defaults for new cards come from config.

**Design Touchstones:**
- **[AFFiNE](https://github.com/toeverything/AFFiNE):** Fluidity between structured Document ("Page") mode and spatial Whiteboard ("Edgeless") mode, visual frames/connectors—while replacing opaque CRDT/SQLite storage with plain, AI-readable files.
- **[QOwnNotes](https://github.com/pbek/QOwnNotes):** Plain-text file ownership, fast panel/tree workflow, zero lock-in.
- **[Zim Wiki](https://zim-wiki.org/):** Plain files on disk rendered and edited directly as clean, formatted documents with effortless wiki linking—no raw markup clutter.
- **[Doom Emacs](https://github.com/doomemacs/core):** Buffers vs. windows/panes model, keyboard-first speed, zero bloat, and deep theme/UI customizability.

**Performance Budget:** Measured by `npm run bench` on the reference machine (`bench/README.md`) against a freshly generated temporary workspace. Timing gates run locally. CI runs correctness tests only. Each `BLOCK.md` lists the rows it owns. The targets below are the optimization targets. `config/budgets.json` holds the active gates currently enforced by the bench runner.

| Row | Interaction | Target |
| :--- | :--- | :--- |
| `coldStart` | Cold start to usable workspace (tree visible, last pane rendered) | ≤ 1.5 s |
| `openNote` | Open a note under 100 KB from the tree | ≤ 100 ms |
| `keystrokeToPaint` | Keystroke to paint in any editor | ≤ 16 ms, never blocked by autosave or indexing |
| `panZoom` | Pan/zoom on the 1,000-card board | 60 fps sustained, no single frame over 33 ms |
| `enterCardRich` / `enterCardMonaco` | Enter a card (editor mounted and focused) | ≤ 150 ms rich/plain, ≤ 300 ms Monaco |
| `externalChangeVisible` | External file change shown in tree and open pane | ≤ 500 ms |
| `searchFirstResults` | Workspace search, first results | ≤ 50 ms |
| `indexOnOpen` | Background index of `bench/` on open | ≤ 5 s, interaction never blocked |
| `idleCpu` | Idle CPU, window open, nothing focused | ~0% (no polling loops; a board's live cards run only while mounted) |
| `boardMemory` | Memory with the 1,000-card board open | ≤ 500 MB total |

**Bench Workspace:** Generated by `scripts/generate-bench.ts` from a fixed seed (`scripts/bench/spec.ts`) so two runs produce identical trees.

| Content | Spec |
| :--- | :--- |
| Notes | 10,000 `.md` files in folders nested up to 8 deep. Sizes: 90% under 10 KB, 9% 10–100 KB, 1% 100 KB–2 MB. Average 3 relative links per note; 5% with frontmatter, 5% CRLF, 1% with BOM, 2% with non-ASCII text (CJK, emoji, em dashes) |
| Board | One `bench.canvas`: 1,000 nodes (600 text, 280 file nodes pointing at notes and media, 20 pointing at the HTML pages' JS and CSS files, 20 pointing at HTML pages, 80 groups), 800 edges, 200 of them labeled |
| HTML pages | 20 pages, each in its own folder with one CSS and one JS file; 5 run a continuous animation |
| Media | 50 MB total: PNG, JPEG, and SVG images, 5 PDFs, 1 short MP4 |

**Config Values (`config/behavior.json`):**

| Key | Value | Meaning |
| :--- | :--- | :--- |
| `autosaveDebounceMs` | 500 ms | Quiet time after the last edit before autosave |
| `tokenCountDebounceMs` | 250 ms | Quiet time before counting tokens for the current document or selection |
| `richSaveDebounceMs` | 250 ms | Quiet time after a rich-editor edit before the worker serializes it into the buffer; autosave's own debounce follows |
| `syncTimeoutMs` | 30 s | Timeout for a local network sync request. |
| `llmTimeoutMs` | 2 min | Timeout for a user-triggered local/OpenAI-compatible LLM API request in main. |
| `syncDiscoveryMs` | 900 ms | Wait for the paired main computer to answer a manual discovery request before trying its saved address. |
| `syncFileLimitBytes` | 128 MiB | Maximum sync file or network payload. |
| `updateCheckTimeoutMs` | 10 s | Timeout for the manual GitHub build check in Settings. |
| `closeFlushTimeoutMs` | 2 s | Delay before showing one cancellable wait dialog. Only close and quit allow a separately confirmed exit while the editor has not replied. |
| `windowStateDebounceMs` | 500 ms | Quiet time after the window stops moving or resizing before its place is saved |
| `rendererReloadWindowMs` | 30 s | After the window's page crashes and reloads on its own, a second crash within this time asks to Reload or Quit instead |
| `indexRestartLimit` | 3 | Automatic restarts of a failed search worker before search shows as unavailable with a Retry button |
| `indexRestartBackoffMs` | 1 s | Wait before restarting a failed search worker, doubling with each restart |
| `watcherRestartLimit` | 3 | Automatic resubscribes after the file watcher reports an error, before live updates show as stopped with a Retry button |
| `watcherRestartBackoffMs` | 1 s | Wait before resubscribing the file watcher after an error, doubling with each restart |
| `watcherStableResetMs` | 1 min | A file watcher subscription that stays live this long earns back all its automatic restarts |
| `diagnosticsLogLimitBytes` | 1 MB | Size at which the main-process diagnostics log (app data `logs/diagnostics.log`) rolls over to `diagnostics.1.log` |
| `textSizeLimitBytes` | 2 MB | Larger files open in Code/Raw read-only and are not versioned or indexed |
| `watcherIgnoreGlobs` | `.notes-sync.json`, `.git`, `node_modules`, `dist`, `dist-*`, `build`, `out`, `target`, `.next`, `__pycache__`, `.venv` | Paths the watcher and scanner skip |
| `renameRetryCount` / `renameRetryBackoffMs` | 5 / 50 ms, doubling | Windows atomic-rename retry |
| `conflictFatigueCount` / `conflictFatigueWindowMs` | 3 / 60 s | Conflicts on one file within the window collapse the bar to the header indicator |
| `externalReviewLimit` / `externalReviewGroupMs` | 250 paths / 2 s | Changes keeps the latest external edits per workspace session and groups nearby events |
| `conflictQuietMs` | 30 s | No external write for this long restores the full bar |
| `historySessionIdleMs` | 2 min | A gap this long ends an editing session |
| `historySessionIntervalMs` | 5 min | At most one version per interval inside a session |
| `historyFullRetentionDays` / `historyDailyRetentionDays` | 7 / 90 | Keep all versions, then one per day |
| `trashUndoMaxBytes` | 128 MiB | Workspace session budget for file tree delete snapshots, oldest evicted first |
| `historyMaxBytes` | 1 GB | Total history cap, oldest evicted first |
| `tombstoneWindowMs` | 3 s | Delete-then-create window for external move detection |
| `tombstoneMinBytes` | 64 bytes | Files at or below this size never match as moves |
| `largeFileHashEdgeBytes` | 64 KB | Head and tail size hashed for large binaries |
| `cullingMarginPx` | 48 px | Canvas preload margin around the viewport, enlarged for sparse boards |
| `lowDetailZoom` | 0.35 | Below this zoom, cards render placeholders |
| `liveCardZoom` | 0.175 | Below this zoom, live cards (pages, PDFs, video, YouTube) render placeholders too; half of `lowDetailZoom` |
| `canvasMinZoom` / `canvasMaxZoom` | 0.15 / 2.5 | Board zoom range |
| `dragThresholdPx` | 3 px | Pointer travel before a press on a card becomes a drag |
| `newCardSize` | 300 × 180 | Size of a new card on a board |
| `newShapeSize` | 200 × 140 | Size of a new outline shape or block on a board |
| `newStickySize` | 200 × 200 | Size of a new sticky note on a board |
| `minCardSize` | 120 × 60 | Smallest size a card can be resized to |
| `cardPreviewBytes` | 16 KB | How much of a file a board's file card reads for its preview |
| `cardUpgradesPerFrame` | 16 | Cards that turn from placeholder to full detail per frame, so a zoom out never mounts hundreds in one frame |
| `detailCardBudget` | 100 | A board with fewer cards keeps full detail and mounts cards further out: `lowDetailZoom` and `liveCardZoom` scale by cards ÷ 100, `cullingMarginPx` by its inverse |
| `minPaneSizePx` | 160 px | Smallest a pane can be dragged to in a split |
| `sidebarWidthRange` | 180–640 px | Narrowest and widest the sidebar can be dragged; the main area keeps `minPaneSizePx` |
| `readingPlacePollMs` | 1500 ms | How often an open PDF's current page is read, so it reopens where you left off |
| `svgFrameMs` | 500 ms | Default interval between numbered SVG frames in articles and Preview |
| `treeDoubleClickMs` | 600 ms | A tree double-click within this of its first click puts back the tab that click replaced; also type-ahead timeout in the tree |
| `fontScaleRange` | 0.75–1.5 | Range of the Settings font-size scale |
| `keymap` | Mod+P open file, Mod+Shift+P commands, Mod+S save file, Mod+Alt+S save all, Mod+\ / Mod+Shift+\ split right / down, Mod+W close tab, Ctrl+Tab / Ctrl+Shift+Tab next / previous tab, Mod+1–4 focus pane, Mod+E toggle view, Mod+Alt+Z Zen, Mod+Alt+T theme, Mod+, settings, Ctrl+` new terminal, Mod+Shift+F search, Mod+Alt+N capture, Mod+Alt+K make task, Mod+Shift+E focus tree | Default hotkey per command id |
| `terminalShell` | empty | The terminal's shell; empty: PowerShell on Windows, the login shell elsewhere |
| `terminalMaxSessions` | 8 | Most terminal shells running at once |
| `terminalScrollback` | 5000 lines | Lines a terminal keeps above the screen |
| `bundleMaxBytes` | 400,000 bytes | Size past which a context bundle cuts its linked files to excerpts; the starting files stay whole |
| `webReloadDebounceMs` | 100 ms | Quiet time after a Live Web page's files change before it reloads, and before unsaved buffer text is pushed to it |
| `binaryChunkBytes` | 64 KB | Chunk size read at a time by the binary and hex inspector |
| `archivePreviewLimitBytes` | 1 MB | Largest uncompressed entry previewed inline from an archive or Office container |
| `archiveEntryLimit` | 10000 | Archive entries listed in the container view; the total still counts every entry |
| `inspectFileLimitBytes` | 512 MiB | PDFs and archives larger than this are not read for previews |
| `inspectExpandedLimitBytes` | 256 MiB | Bytes decompressed in all while reading one PDF or archive, so a compression bomb stops early |
| `inspectTimeoutMs` | 15 s | Reading a PDF, archive or SQLite file in its worker stops after this long |
| `inspectMemoryLimitMb` | 512 MB | Heap limit for the worker that reads one PDF, archive or SQLite file |
| `sqliteMaxRows` | 500 | Default row limit returned per SQLite table or read-only query preview |
| `sqliteCountLimit` | 100000 | Rows counted per SQLite table before the count shows as that number with a plus |
| `canvasSnapPx` | 8 px | Screen-pixel snap threshold for smart alignment guides on boards |
| `canvasCloneOffsetPx` | 32 px | World-unit offset applied when duplicating or pasting board cards |
| `presentationStepMs` | 280 ms | Camera flight duration when stepping between frames in Canvas Presentation Mode |
| `pageColumnWidthPx` | 380 px | Default width of a new click-anywhere text column on a Notebook `.page` |

**Where the Effort Goes:** Plain Markdown vaults, a live file tree, split panes, and JSON Canvas are table stakes. Design and engineering time should concentrate on what sets Notes App apart: live HTML/CSS/JS cards and inline interactive snippets on boards and `.page` notebooks, notes and files that AI agents and humans edit safely together, rich built-in studios for real workspace files, and frictionless LLM context tools.

---

## 2. Anti-Patterns — Do Not Repeat

1. Never tie file viewing to a spatial canvas; every file opens directly in a pane.
2. Never force raw Markdown syntax on readers as the default view for `.md`.
3. Never sanitize workspace `.html` files into static HTML fragments; run them live in sandboxed `workspace-web://` frames.
4. Never use depth-capped unvirtualized trees, manual-refresh trees, or per-file `fs.watch` handles.
5. Never mix buffers, tree, search, and geometry in one monolithic store, hide boards in a hidden project JSON, or force external files read-only.

---

## 3. Architectural Decisions & Invariants

### Clarification 1: Clean Note Presentation Without Breaking Plain-File / LLM Compatibility
- **The Problem:** Markdown won because scripts, `git`, and LLMs parse it effortlessly—not because humans enjoy reading `###`, `**bold**`, and `[links](path)` in monospace text. At the same time, plain `.txt` files should stay plain text, and editing an agent-written `.md` note must never silently reformat untouched lines.
- **The Architecture (Source-First Live Preview for `.md`, Plain Text for `.txt`, Rich for `.docx`/`.rtf` & Text Cards):**
  - **Markdown View (`markdown-view`):** `.md`, `.markdown`, and `.mdx` open by default in CodeMirror 6 live preview directly over the file's own text. Syntax marks (`#`, `**`, `>`, bullets, task markers, links) hide everywhere except where the caret is editing; formatting toolbar (`FormatToolbar`), native right-click Format menu, and `[[` link completion edit the raw text directly. Notes offer **Markdown**, **Article** and raw **Text** (`code-view`, Monaco). Obsidian Kanban notes offer **Kanban** in place of **Article**. **Rich Note** is not offered on `.md`.
  - **Plain Text (`code-view`):** `.txt` files render strictly as plain text in Monaco (`plaintext`) with no Markdown or Rich modes offered.
  - **Rich Note View (`rich-editor` + `md-bridge`):** `.docx` and `.rtf` documents (converted to/from Markdown by `rich-docs`) open in the ProseMirror rich editor (switching cleanly to `Markdown`, plus Office `Preview` for `.docx`), and whiteboard inline text cards use `RichTextEditor`.
  - **On-Disk Format:** `.md` and `.txt` stay plain, untouched text on disk; in `markdown-view` and `code-view`, edits modify only the characters typed while preserving BOM and CRLF. Whenever a note needs custom layout, CSS, or interactive widgets beyond prose, use a `.page` notebook or an `.html` file instead.
- **Write Safety Rules (Universal + `md-bridge` Round Trip):**
  - **Write only on user edits.** A buffer becomes dirty only from a user edit. Loading, parsing, and normalizing never mark it dirty.
  - **Line endings and encoding are preserved.** A CRLF file stays CRLF, and a BOM stays if one was present.
  - **External reloads keep your place.** On a clean buffer reload, `markdown-view` applies one minimal CodeMirror diff outside undo history, `rich-editor` applies a block-diff ProseMirror transaction with `addToHistory: false`, and `code-view` keeps cursor and scroll position while clearing Monaco's undo stack.
  - **`md-bridge` round-trip guarantees (for `rich-editor`, reference rewrites, and board text cards):**
    - **Semantic gate:** parse → serialize → parse yields a structurally equal mdast (ignoring `position` offsets and allowing co-extensive inline marks in any nesting order). Tested continuously across `fixtures/md-corpus/` (`scripts/md-corpus/gates.test.ts`).
    - **Block-range patching:** mdast offsets are UTF-16 code-unit indexes on the decoded, BOM-stripped string. Saves patch only changed list items, table rows, or top-level blocks (falling back to the smallest verifying enclosing block, and holding whole-file normalization rewrites in `NormalizationBar` so nothing rewrites silently).
    - **Preserve unmodeled content:** frontmatter is held aside byte-for-byte; unknown blocks become opaque raw nodes. Unrepresentable loss in `RichNoteView` falls back to `CodeView` with a banner.

### Clarification 2: Offline Sandboxed HTML / CSS / JS + Live Board Cards
- **The Problem:** Web pages in a workspace should run real CSS, ES modules, charts, and local multi-file assets (`./styles.css`, `./app.js`), while staying safely isolated from the user's disk and network.
- **The Architecture:**
  - **Dedicated `workspace-web://` Sandbox Protocol:** Each mounted `.html` page gets an in-memory 128-bit capability token on one shared host: `workspace-web://page/<token>/<entry>`. One shared host keeps all page frames in a single Chromium renderer process while `<iframe sandbox="allow-scripts">` gives each frame an opaque origin (`Origin: null`). Tokens are revoked on unmount and workspace close.
  - **Folder Scope (and Root-Level Isolation):** A subfolder `.html` page resolves relative paths strictly inside its own folder (`../` collapses at root, symlinks escaping the folder are rejected). A root-level `.html` file has scope limited to that single file (no sibling access). Shared assets belong inside the page's folder; never widen `rootDir`.
  - **Inline HTML/CSS/JS on `.page` and `.canvas` (`web:mountInline`):** Text nodes containing self-contained HTML/CSS/JS (with no external `<script src>`, stylesheet links, or `@import`) render live under `WEB_INLINE_CSP` with zero workspace file access and zero network access.
  - **Strict Offline CSP & No Navigation Out:** Workspace pages carry `WEB_PAGE_CSP` (`default-src workspace-web: data: blob: 'unsafe-inline'; form-action 'none'; sandbox allow-scripts`) and `Access-Control-Allow-Origin: *` for opaque-origin CORS fetches/modules. Never add `allow-same-origin` or `allow-popups`. Main cancels any navigation away from a frame's own token (`will-frame-navigate`) and denies all permissions.
  - **Unsaved Overlays & Hot Reload:** Dirty open buffers inside a mounted page's scope are served ahead of disk (`web:overlay`), and changes reload visible pages after `webReloadDebounceMs`.
  - **Hotkeys Forwarded:** Main's `before-input-event` matches `keymap` inside focused page, PDF, and YouTube frames and forwards hits as `web:key`.
  - **Live Board Cards:** On `.canvas`, HTML, PDF, video, and YouTube cards render live down to `liveCardZoom` (half of `lowDetailZoom`), taking pointer input only while entered, and unmounting once outside the culled area (`cullingMarginPx`). On `.page`, embeds run live in-place with an active-drag pointer shield.

### Clarification 3: Decoupling Buffers from Viewports (Workspace & Notebook Modes)
- **The Architecture:** Split the app into **three clean layers**:
  1. **Workspace & File Buffer Store:** Owns the folder tree, file watching, and one shared in-memory `FileBuffer` per open file path. Buffers live in the renderer; watching, writing, and history live in main.
  2. **Viewport Shell (`app-shell` + `pane-layout`):** Supports two modes over the same buffers and files, both offered with a switch by default (new installs start in Notebook); Settings can offer only one (`AppSettings.viewModes`, `shellMode`): **Workspace mode** (recursive split panes, tabs per pane, Zen mode, file tree, terminal, Recent Operations, Links) and **Notebook / Binder mode** (2-column Sections → Pages binder over real folders with one focused pane).
  3. **View Renderers (`src/renderer/view-renderers/rules.ts`):** Any Viewport renders `(filePath, viewMode)`:
     - **Markdown View** (`.md`, `.markdown`, `.mdx` default; switchable on `.docx`, `.rtf`, `.kanban`): CodeMirror live preview directly over file text, with a Properties form for frontmatter
     - **Article View** (switchable on `.md`, `.markdown`, `.mdx`; default for notes with `layout: article`): the note read as a wiki page with an info box, Contents and backlinks; writes nothing
     - **Code / Text View**: Monaco editor — sole view for `.txt` and code files; raw `Text` toggle on `.md`; raw `Code` toggle on `.html`, `.canvas`, `.page`, `.kanban`, and text-backed media files
     - **Rich Note View** (`.docx`, `.rtf` default via `rich-docs`, plus whiteboard inline text cards): ProseMirror editor over `md-bridge`
     - **Notebook Page View** (`.page` default; switchable on `.canvas`): OneNote-style paper sheet with click-anywhere text columns and live embeds over JSON Canvas 1.0
     - **Whiteboard View** (`.canvas` default; switchable on `.page`): infinite zoomable spatial board over JSON Canvas 1.0
     - **Kanban View** (`.kanban` default; auto-opened and switchable on `.md` files with Obsidian `kanban-plugin:` YAML frontmatter): drag-and-drop Obsidian-compatible Markdown Kanban board
     - **Live Web View** (`.html`, `.htm`): offline sandboxed `workspace-web://` iframe with hot-reload
     - **Data / Media View** (`Preview`): images/SVG, video/audio, PDF (Chromium's viewer in a `canvas-file://` frame), editable CSV/TSV/JSONL spreadsheets, JSON/GeoJSON explorer, Jupyter `.ipynb`, Mermaid/Excalidraw diagrams, 3D meshes, archives/Office/EPUB, read-only SQLite, fonts, and WASM/hex inspector

### Clarification 4: Plain-File Truth Without CRDTs, SQLite App Storage, or Localhost Daemons
- **Keep Electron Desktop:** Electron's main process provides a local Node runtime, native OS Trash, zero-copy custom protocols (`canvas-file://`, `workspace-web://`), and native spellcheck/context menus without port conflicts or browser tab clutter.
- **Trusted Single Source of Truth (No CRDTs, No External Read-Only Lock):**
  - Supports **Auto-Save** (debounced by `autosaveDebounceMs`) and **Manual Save** (`AppSettings.autoSave`).
  - Buffer saves compare a content hash as well as the timestamp. Before switching folders or closing, save the latest revision or verify its recovery copy in the original workspace. Existing nonempty Word and RTF files require an explicit choice to edit a copy or verify a native backup before editing in place.
  - **Check `mtime` before every write.** If the file changed on disk since the buffer last read it, the write is held, unsaved text is snapshotted to History as `local-unsaved`, and `ConflictBar` offers *Accept Disk / Keep Mine*. Autosave never resolves a conflict on its own.
  - **Conflict-bar fatigue collapse:** Repeated conflicts on one file within `conflictFatigueWindowMs` collapse the bar to a header indicator until `conflictQuietMs` passes without conflict. Every conflict still snapshots `local-unsaved` first so typing is never lost.
  - **One recursive watcher (`@parcel/watcher`):** Uses `watcherIgnoreGlobs` and self-write suppression (armed before the atomic rename).
  - **Windows atomic writes:** Retry temp-file renames on `EPERM`/`EBUSY` (`renameRetryCount`, `renameRetryBackoffMs`).
  - **Single mutation funnel:** Every create, write, rename/move, copy, and delete goes through `write-path`. No other block calls `fs` mutation APIs.
  - **Canonical paths:** Every contract identifies files by workspace-relative POSIX `WsPath` (NFC-normalized, case preserved; case-folded map keys on Windows/macOS). Absolute paths and backslashes never cross a contract.
- **Single Startup Scan, In-Memory Indexes:**
  - Relationships live on disk in standard relative links inside notes/HTML and edges inside `.canvas`/`.page` files.
  - On workspace open, `workspace-scanner` reads every text file once off the renderer thread and feeds `history`, `reference-index`, and `text-index` (worker thread), which then update incrementally from watcher events and writes.

### Clarification 5: Spatial Boards (`.canvas`), Notebook Pages (`.page`), Kanban (`.kanban`) & LLM Context
- **One File Per Board or Page:** Every `.canvas` whiteboard, `.page` notebook, and `.kanban` board is a standalone plain file right inside your workspace folders. Moving or committing a folder keeps everything together, and agents can read or generate them directly on disk.
- **Extract to Note File:** Inline text cards on `.canvas` boards and cards on `.kanban` boards support one-click creation of real `.md` files in the workspace.
- **Frictionless LLM Feeding:**
  1. **Direct Vault Co-Editing:** Any CLI/IDE AI agent reads and edits the folder directly while the app reflects changes live.
  2. **Copy Context Bundle** opens an editable preview for files, folders and selected board cards. Unsaved text and one-hop relationships are included where applicable. Files may be excluded and text redacted before copying. `bundleMaxBytes` limits linked material.
  3. **Make task** links one board card to the source Page or note. Completion belongs to the board. The task and captured excerpt can be previewed together.

### Clarification 6: Local File History (The Safety Net for Unlocked Files)
- External changes are grouped for review in the current workspace session. Marking a file reviewed leaves disk, History and conflict decisions unchanged.
- **The Architecture:** Every text file under `textSizeLimitBytes` (including `.canvas`, `.page`, `.kanban`, and `.docx`/`.rtf` as Markdown) is versioned in app data under `history/<workspace-id>/`, keeping the workspace folder clean.
  - **Storage:** Content-addressed blobs (`blobs/<sha256>`) plus append-only per-file logs (`log/<sha256-of-case-folded-path>.jsonl`) recording `{ time, hash, source: "app" | "external" | "restore" | "delete" | "initial" | "local-unsaved", size }`, plus an `index.json` cache snapshot. Renames/moves through `write-path` follow the file.
  - **Workspace identity:** Random UUID in app data keyed by absolute root path; `access:reattach` rebinds moved workspace folders to their previous history.
  - **Recording & coalescing:** Pre-write snapshots ensure every app write is revertible; external watcher changes are never coalesced; app typing and `local-unsaved` snapshots coalesce per session (`historySessionIdleMs`, `historySessionIntervalMs`); baseline seeding runs from the startup scan.
  - **Retention:** Full retention for `historyFullRetentionDays`, then daily for `historyDailyRetentionDays`, capped at `historyMaxBytes` (newest entry per file never evicted).
  - **UI:** Per-file *History* view with Monaco diff and one-click *Restore*, plus *Deleted Files* view for trashed/removed files.

### Clarification 7: Link & Reference Integrity Across Renames and Moves
- **One On-Disk Link Format:** Notes write standard relative links (`[label](./target.md)`). `[[` provides a fuzzy completion shortcut that inserts relative links; foreign `[[wikilinks]]` are resolved by file name and flagged when ambiguous or broken.
- **Reference Index (`reference-index`):** Maps target paths to every reference in `.md`, `.markdown`, `.kanban`, `.canvas`, `.page`, and `.html` files, powering move rewrites, Broken References, Links panel, and Context Bundles without a second index.
- **In-App Moves:** Plans rewrites before moving (*Update N links in M files*, with optional auto-update setting), writes atomically through `write-path` as one undoable operation, and lists `.html` links without auto-rewriting them. Case-only renames on Windows route through a temp name.
- **External Moves:** Short-lived hash tombstones (`tombstoneWindowMs`, `tombstoneMinBytes`, 1-to-1 match only) detect external moves, rewrite references automatically, and show an *Undo* toast.
- **Broken References:** Listed with filename suggestions and one-click repair in the *Broken References* panel, and inline *Locate* on missing board file cards.

### Clarification 8: Scoped Undo Model
- **Three scoped undo stacks, one visible surface:**
  1. **Per-editor text undo:** Owned by each open editor (CodeMirror, Monaco, ProseMirror, Kanban buffer undo, or Notebook Page column undo) and wired to the pane header `↶`/`↷` buttons.
  2. **Per-document spatial undo (`canvas-document`):** Command-object undo/redo for `.canvas` and `.page` documents; clears on external disk reload so commands never replay over an agent's rewrite.
  3. **Workspace operations** in Recent Operations include moves with link rewrites, History restores, reference repairs and linked task creation. Check each affected file before undo and redo. Task operations must preserve later board edits even when timestamps match.
- **External changes never enter undo:** Undo is for your actions; History is for everyone's.

---

## 4. Repository & Process Layout

`ARCHITECTURE.md` is the authoritative system-as-is layout. Summary reference:

| Path | Holds |
| :--- | :--- |
| `src/contracts/` | Typed APIs, events, and IPC channel definitions shared by every process |
| `src/main/<block>/` | Main-process blocks, each with its `BLOCK.md` |
| `src/preload/` | The one sandboxed preload bridge exposing `src/contracts/ipc.ts` allowlists, zero logic |
| `src/renderer/<block>/` | Renderer blocks, each with its `BLOCK.md` |
| `src/shared/<block>/` | Pure, process-agnostic modules usable from main and renderer (no Electron or DOM imports) |
| `config/` | `tokens.json`, `behavior.json`, `budgets.json` |
| `fixtures/` | Markdown round-trip regression corpus (`fixtures/md-corpus/`) |
| `scripts/` | Build, token compiler, bench generator/probes, corpus runner, `docs:check` |
| `bench/` | Generated bench workspace (gitignored) plus `bench/README.md` |
| `docs/` | `docs/VISION.md`, `docs/README.md`, `docs/RELEASE.md` |

### Block Inventory

Every block has a `BLOCK.md` in `src/<process>/<block>/`. Adding or removing a block updates this table and `ARCHITECTURE.md` in the same change (`npm run docs:check`).

| Block | Process | Job |
| :--- | :--- | :--- |
| `access` | main | Granted workspace roots and path containment; every path-taking IPC handler checks it |
| `workspace-scanner` | main | One startup read of every text file; streams contents to `history`, `reference-index`, and `text-index` |
| `watcher` | main | Recursive workspace watch (`@parcel/watcher`), ignore globs, self-write suppression |
| `write-path` | main | The only disk mutation funnel: `mtime` check → history record → atomic write/rename/delete with Windows retry → watcher suppression |
| `rich-docs` | main | Word (`.docx`) and RTF documents read and written as Markdown by `write-path` for Rich/Markdown editing |
| `history` | main | Content-addressed versions, JSONL logs, baseline seeding, coalescing, retention |
| `operation-stack` | main | Workspace-level undoable operations with `mtime`-checked undo/redo |
| `buffer-store` | renderer | One `FileBuffer` per open path; dirty state; auto-save or manual save/revert; reload and conflict events |
| `file-tree` | renderer | Virtualized tree state, expansion memory, sort order and manual order, pins, multi-selection, keyboard shortcuts; CRUD via `write-path` / `operation-stack` |
| `code-view` | renderer | Monaco editor bound to a buffer (sole view for `.txt` and code, raw `Text`/`Code` switching, board code cards) |
| `conflict-bar` | renderer | Accept Disk / Keep Mine, fatigue collapse, whole-file normalization diffs |
| `history-view` | renderer | Version list, Monaco diff, Restore, Deleted Files |
| `app-shell` | renderer | Composition root: Workspace tree/split-panes or Notebook Binder sidebar, pane views, commands, context menus, and dialogs |
| `media-protocol` | main | `canvas-file://` streaming with HTTP Range for images, video, audio, fonts, and PDFs (granted paths only); PDF viewer page for reading places |
| `canvas-document` | renderer | `.canvas` and `.page` JSON Canvas 1.0 load/save and per-document command-object undo |
| `whiteboard-view` | renderer | Infinite Whiteboard (`WhiteboardView`) and OneNote-style Notebook Page (`NotebookPageView`) over a `canvas-document` |
| `reference-index` | main | Target path → referencing locations (`.md`, `.markdown`, `.kanban`, `.canvas`, `.page`, `.html`); move/rename rewrites; tombstones |
| `broken-references` | renderer | Broken References panel: broken/ambiguous links and board file nodes, suggestions, one-click repair |
| `md-bridge` | shared | mdast ↔ ProseMirror schema, serializer handlers, block-range patcher, link extraction |
| `pane-layout` | renderer | Split/tab layout model, Zen mode, session restore |
| `view-renderers` | renderer | `(filePath, viewMode)` → renderer registry, view routing/labels (`rules.ts`), `KanbanView`, `FormatToolbar`, `active-format`, Data/Media studios, and PDF/EPUB reading places and bookmarks |
| `theme-engine` | renderer | `tokens.json` → CSS custom properties; presets, custom themes, shell/save modes, optional interface parts, keymaps, and the Settings view (Display and General) |
| `command-palette` | renderer | Commands, runtime keymap overrides, and command/file palettes |
| `rich-editor` | renderer | ProseMirror surface over `md-bridge` (for `.docx`, `.rtf`, and whiteboard inline text cards), with `md-bridge` in a worker |
| `markdown-view` | renderer | CodeMirror live preview over a note's buffer (default for `.md`/`.markdown`/`.mdx`, switchable on `.docx`/`.rtf`/`.kanban`, plus entered note cards), Properties form, table tidying |
| `web-sandbox` | main | `workspace-web://` handler, token map, folder/inline scope, `WEB_PAGE_CSP`/`WEB_INLINE_CSP`, unsaved-text overlays, frame guards |
| `web-view` | renderer | Live Web View pane and board HTML cards: one sandboxed frame per mount, hot-reload on change |
| `text-index` | main | In-memory full-text BM25 index in a worker thread, fed by `workspace-scanner`, `watcher`, and `write-path` |
| `sync` | main | Optional paired local network or cloud folder sync of saved workspace files |
| `agent-support` | main | Workspace instructions and optional session-scoped MCP tools |
| `llm` | main | Local Ollama / OpenAI-compatible LLM API connection, model listing, and reusable task runner (SVG icons, animated SVGs, Markdown/frontmatter helpers) |
| `context-bundler` | main | Structured LLM Markdown bundles from notes, folders, and board card selections |
| `search-view` | renderer | Search tab: results grouped by file with highlighted matching lines |
| `links-panel` | renderer | Sidebar Links section: incoming links, outgoing links, and board edges |
| `article-view` | renderer | A Markdown note read as a wiki article: properties info box, contents, backlinks |
| `terminal-host` | main | Shells for terminal tabs on `node-pty`: shell choice, start, input, resize, kill |
| `terminal-view` | renderer | Terminal tabs: session registry and `xterm.js` view |

### Process Rules

The optional update check runs in main only when requested from General settings. It reads public release metadata from GitHub without workspace content. The updater never checks in the background or installs automatically.

1. **The renderer is untrusted and offline.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`; IPC answers only the app's top-level frame; `APP_CSP` allows bundle scripts only, no `eval`, no network, plus `frame-src workspace-web: canvas-file: http: https:` (the web schemes exist only so main's frame guard intercepts and cancels navigations instead of Chromium replacing the frame with an error page). The sole renderer network exception is a board/page YouTube embed from `youtube-nocookie.com`.
2. **Web pages are a lower trust tier.** Workspace `.html` pages run only in `workspace-web://` frames with folder scope and `WEB_PAGE_CSP`; inline HTML/CSS/JS nodes run under `WEB_INLINE_CSP` with zero disk access.
3. **A whiteboard card is inert until entered.** Exactly one card takes input at a time. Live cards render live without being entered, but take pointer input only when entered.
4. **Every file opens editable.** Editor writes check `mtime` and record the previous version in History. Enabled sync checks the expected file hash and delivers incoming writes as external changes.
5. **Buffers live in the renderer; disk lives in main.** The renderer never touches `fs`. Reads, writes, watching, history, and indexing happen in main behind contracts.
6. **One `registerSchemesAsPrivileged` call** in `src/main/schemes.ts` registers every custom scheme.
7. **Main decides what a terminal runs.** The renderer can start a shell for a terminal tab, type into it, resize it, and close it; main chooses the program, arguments, environment, and working directory.
