# Notes App configuration and behavior

[Architecture](../ARCHITECTURE.md) describes the running application. This reference lists the configured limits, runtime behavior and [source blocks](#block-inventory).

## 1. Configuration

The [configuration loader](../src/shared/config/) validates [behavior settings](../config/behavior.json), [visual tokens](../config/tokens.json) and [performance limits](../config/budgets.json). The token compiler generates `src/renderer/generated/tokens.css`. Settings and custom themes are stored separately in the app profile.

**Performance Budget:** `npm run bench` compares the measurements below with [the active limits](../config/budgets.json). The [benchmark guide](../bench/README.md) describes the workspace, hardware and recorded results. CI runs separately from these local probes.

| Row | Measurement | Active limit |
| --- | --- | ---: |
| `coldStart` | Process start to visible tree and restored pane | ≤ 3,000 ms |
| `openNote` | Median time from a tree click to editor paint for notes under 100 KiB | ≤ 200 ms |
| `keystrokeToPaint` | 95th percentile for typing in Markdown | ≤ 33 ms |
| `panZoom` | Board frame rate and longest frame | ≥ 30 fps and ≤ 67 ms |
| `enterCardRich` | Enter a Markdown file card and focus its editor | ≤ 300 ms |
| `enterCardMonaco` | Enter a code card and focus Monaco | ≤ 600 ms |
| `externalChangeVisible` | External edit visible in the tree and open pane | ≤ 1,000 ms |
| `searchFirstResults` | First workspace search results | ≤ 100 ms |
| `indexOnOpen` | Background indexing at startup | ≤ 10,000 ms |
| `idleCpu` | CPU usage across app processes after startup | ≤ 1% |
| `boardMemory` | Total app memory with the 1,000-card board open | ≤ 750 MiB |

**Bench Workspace:** The [generator](../scripts/bench/generate.ts) uses the fixed seed and distribution in [the benchmark specification](../scripts/bench/spec.ts).

| Content | Spec |
| :--- | :--- |
| Notes | 10,000 `.md` files in folders nested up to 8 deep. 90% under 10 KB, 9% 10–100 KB, 1% 100 KB–2 MB. Average 3 relative links per note. 5% with frontmatter, 5% CRLF, 1% with BOM, 2% with non-ASCII text (CJK, emoji, em dashes) |
| Board | One `bench.canvas` with 1,000 nodes (600 text, 280 file nodes pointing at notes and media, 20 pointing at the HTML pages' JS and CSS files, 20 pointing at HTML pages, 80 groups), 800 edges, 200 of them labeled |
| HTML pages | 20 pages, each in its own folder with one CSS and one JS file. Five run a continuous animation |
| Media | 50 MiB of image, PDF and MP4 fixtures. JPEG filenames contain PNG data. The MP4 contains a placeholder payload. |

**Config Values (`config/behavior.json`):**

| Key | Value | Meaning |
| :--- | :--- | :--- |
| `autosaveDebounceMs` | 500 ms | Delay after the most recent edit. Each edit restarts the timer. |
| `tokenCountDebounceMs` | 250 ms | Quiet time before counting tokens for the current document or selection |
| `tokenWorkerIdleMs` | 1000 ms | Time to keep the tokenizer after the last visible token counter closes |
| `richSaveDebounceMs` | 250 ms | Quiet time after a rich-editor edit before the worker serializes it into the buffer. The Auto-Save timer starts after serialization. |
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
| `indexStableResetMs` | 1 min | Time in the ready state that resets the search retry count |
| `watcherRestartLimit` | 3 | Automatic retries after a subscription or event batch fails. The workspace then offers Retry. |
| `watcherRestartBackoffMs` | 1 s | Wait before resubscribing the file watcher after an error, doubling with each restart |
| `watcherStableResetMs` | 1 min | Time with a live subscription that resets the watcher retry count |
| `diagnosticsLogLimitBytes` | 1 MiB | If `logs/diagnostics.log` exceeds this size, the next write rotates it to `diagnostics.1.log` |
| `textSizeLimitBytes` | 2 MiB | Text editing, History and search indexing limit. Larger text files open read-only. |
| `watcherIgnoreGlobs` | `.notes-sync.json`, `.git`, `node_modules`, `dist`, `dist-*`, `build`, `out`, `target`, `.next`, `__pycache__`, `.venv` | Paths the watcher and scanner skip |
| `renameRetryCount` / `renameRetryBackoffMs` | 5 / 50 ms, doubling | Windows atomic-rename retry |
| `conflictFatigueCount` / `conflictFatigueWindowMs` | 3 / 60 s | Conflicts on one file within the window collapse the bar to the header indicator |
| `externalReviewLimit` / `externalReviewGroupMs` | 250 paths / 2 s | Changes keeps the latest external edits per workspace session and groups nearby events. Settings → General → History limits can change the path limit. |
| `conflictQuietMs` | 30 s | No external write for this long restores the full bar |
| `editorHistoryMaxBytes` | 128 MiB | Shared estimate for open undo and redo stacks and inactive editor snapshots per workspace |
| `operationHistoryMaxBytes` | 64 MiB | Estimated memory per workspace session for Recent Operations other than deletions, oldest dropped first |
| `trashUndoMaxBytes` | 128 MiB | Workspace session budget for file tree delete snapshots, oldest evicted first |
| `historyMaxBytes` | 1 GiB | Unique History blob budget per workspace. Versions of any age stay until it is reached, then the oldest go first. |
| `tombstoneWindowMs` | 3 s | Delete-then-create window for external move detection |
| `tombstoneMinBytes` | 64 bytes | Files at or below this size never match as moves |
| `largeFileHashEdgeBytes` | 64 KiB | Head and tail size hashed for large binaries |
| `cullingMarginPx` | 48 px | Canvas preload margin around the viewport, enlarged for sparse boards |
| `lowDetailZoom` | 0.35 | Below this zoom, cards render placeholders |
| `liveCardZoom` | 0.175 | Below this zoom, live cards (pages, PDFs, video, YouTube) render placeholders too. The threshold is half of `lowDetailZoom` |
| `canvasMinZoom` / `canvasMaxZoom` | 0.15 / 2.5 | Board zoom range |
| `dragThresholdPx` | 3 px | Pointer travel before a press on a card becomes a drag |
| `newCardSize` | 300 × 180 | Size of a new card on a board |
| `newShapeSize` | 200 × 140 | Size of a new outline shape or block on a board |
| `newStickySize` | 200 × 200 | Size of a new sticky note on a board |
| `minCardSize` | 120 × 60 | Smallest size a card can be resized to |
| `cardPreviewBytes` | 16 KiB | How much of a file a board's file card reads for its preview |
| `cardUpgradesPerFrame` | 16 | Maximum number of cards upgraded from placeholders per frame |
| `detailCardBudget` | 100 | A board with fewer cards keeps full detail and mounts cards further out. `lowDetailZoom` and `liveCardZoom` scale by cards ÷ 100, and `cullingMarginPx` scales by the inverse |
| `minPaneSizePx` | 160 px | Smallest a pane can be dragged to in a split |
| `sidebarWidthRange` | 180–640 px | Narrowest and widest the sidebar can be dragged; the main area keeps `minPaneSizePx` |
| `readingPlacePollMs` | 1500 ms | Interval between page checks for the PDF reading position |
| `readingPageFrameMs` | 16 ms | Any formatted note view that takes longer than this to rebuild waits for a pause in typing in the editor |
| `readingPagePauseMs` | 150 ms | Length of that pause |
| `codeCopyFeedbackMs` | 2000 ms | How long Docs shows the result of copying a code example |
| `svgFrameMs` | 500 ms | Default interval between numbered SVG frames in articles and Preview |
| `treeDoubleClickMs` | 600 ms | A tree double-click within this of its first click puts back the tab that click replaced; also type-ahead timeout in the tree |
| `fontScaleRange` | 0.75–1.5 | Range of the Settings font-size scale |
| `keymap` | Mod+P open file, Mod+Shift+P commands, Mod+S save file, Mod+Alt+S save all, Mod+\ / Mod+Shift+\ split right / down, Mod+T new tab, Mod+W close tab, Ctrl+Tab / Ctrl+Shift+Tab next / previous tab, Mod+1–4 focus pane, Mod+E toggle view, Mod+Alt+Z Zen, Mod+Alt+T theme, Mod+, settings, Ctrl+\` new terminal, Mod+Shift+F search, Mod+Alt+N capture, Mod+Alt+K make task, Mod+Alt+M add to the Reader margin, Mod+Shift+E focus tree | Default hotkey per command id |
| `terminalShell` | empty | Shell override. The default is PowerShell on Windows and the login shell elsewhere |
| `terminalMaxSessions` | 8 | Most terminal shells running at once |
| `terminalScrollback` | 5000 lines | Lines a terminal keeps above the screen |
| `bundleMaxBytes` | 400,000 bytes | Size past which a context bundle cuts its linked files to excerpts; the starting files stay whole |
| `webReloadDebounceMs` | 100 ms | Quiet time after a Live Web page's files change before it reloads, and before unsaved buffer text is pushed to it |
| `binaryChunkBytes` | 64 KiB | Chunk size read at a time by the binary and hex inspector |
| `archivePreviewLimitBytes` | 1 MiB | Default archive entry preview limit. Office and EPUB parsing allows four times this size per part. |
| `archiveEntryLimit` | 10000 | Archive entries listed in the container view; the total still counts every entry |
| `inspectFileLimitBytes` | 512 MiB | Maximum input size for PDF, archive and SQLite previews and SQLite queries |
| `inspectExpandedLimitBytes` | 256 MiB | Combined decompression allowance for one PDF or archive request |
| `inspectTimeoutMs` | 15 s | Time until an inspection reports a timeout and requests termination. The worker keeps its slot until it exits. |
| `inspectMemoryLimitMb` | 512 MB | Heap limit for the worker that reads one PDF, archive or SQLite file |
| `inspectMaxConcurrent` | 2 | Maximum concurrent inspection workers. Additional requests wait in arrival order. A worker still running `inspectTimeoutMs` after it was told to stop counts as stuck and frees its place; while this many are stuck, new reads are refused instead of waiting. |
| `sqliteMaxRows` | 500 | Default row limit returned per SQLite table or read-only query preview |
| `sqliteCountLimit` | 100000 | Rows counted per SQLite table before the count shows as that number with a plus |
| `canvasSnapPx` | 8 px | Screen-pixel snap threshold for smart alignment guides on boards |
| `canvasCloneOffsetPx` | 32 px | World-unit offset applied when duplicating or pasting board cards |
| `presentationStepMs` | 280 ms | Camera flight duration when stepping between frames in Canvas Presentation Mode |
| `pageColumnWidthPx` | 380 px | Default width of a new click-anywhere text column on a Notebook `.page` |

## 2. Desktop processes

The Electron main process opens one window per profile and owns file access, workspace services and terminal processes. The sandboxed preload exposes `window.notesApi`. The React renderer owns open buffers and the current layout. [Process boundaries](../ARCHITECTURE.md#2-process-boundaries) describe the IPC and frame restrictions.

## 3. Runtime behavior

### Clarification 1. Text and document editing

CodeMirror edits Markdown source and hides syntax away from the caret. Text and Code use Monaco with a CodeMirror fallback for supported files. Word and RTF files open in preview. Editing the original requires a verified sibling backup. History records the Markdown conversion.

The [Markdown bridge](../src/shared/md-bridge/BLOCK.md) checks structural equality after parsing, serialization and reparsing. The comparison ignores source positions and the nesting order of marks over the same span. Patch offsets use UTF-16 code units in BOM-stripped text. The patcher verifies edits to blocks, list items and table rows. A whole-file fallback in Rich editing shows a diff before saving. The [corpus report](../fixtures/md-corpus/REPORT.md) lists the results by file.

### Clarification 2. HTML and media

A [Live Web](../src/renderer/web-view/BLOCK.md) frame loads local assets within its entry folder. A root-level entry has no sibling asset access. The [sandbox](../src/main/web-sandbox/BLOCK.md) mediates optional file and API grants through main. Inline HTML in a Page or Canvas text node receives no SDK, file access or network access. Media streams use `canvas-file://`. Live board cards accept pointer input after entry. Page embeds accept input in place.

### Clarification 3. Modes, panes and buffers

A new profile starts in Notebook with Calm controls. The sidebar offers both modes by default. Workspace displays the file tree, tabs and splits. Notebook displays a section and page binder with one focused pane. Both use the same buffers. The [view table](../ARCHITECTURE.md#view-routing) lists each format and its available views.

### Clarification 4. File access and background work

Workspace file paths use NFC-normalized, slash-separated `WsPath` values. Access resolves paths against the granted root. The scanner lists files and feeds eligible text to History and the reference and search indexes. The watcher reconciles missed changes after subscribing. Failed subscriptions and event batches trigger bounded retries. The recovery scan retains previous entries under unreadable paths. Search rebuilds in a replacement worker after a failure. Closing the workspace settles pending requests.

Auto-Save waits for a pause in editing. Manual Save holds edits until a save or other explicit action. Buffer writes check the disk timestamp and content hash. A conflict suspends Auto-Save and offers **Accept Disk** and **Keep Mine**. Repeated conflicts can collapse the bar into a header badge. Normal exits check pending edits. A renderer crash can lose changes since the last successful save.

### Clarification 5. Boards, Pages, tasks and context

`.canvas` and `.page` store JSON Canvas nodes and edges. Both support Board, Page and Code views. `.kanban` files store Markdown lists and cards. **Make a Linked Task** writes a board card with a link to the source. **Copy Context Bundle** opens an editable preview containing file text, available unsaved edits and related links. Copying uses the current preview.

### Clarification 6. Workspace identity and History

The profile registry maps folder paths to workspace IDs. The app backs up a damaged registry and retains valid records. **Reattach History** assigns a previous ID to a moved workspace. [History](../src/main/history/BLOCK.md) stores content-addressed blobs and per-file JSONL logs. The initial scan seeds the baseline. Distinct saves, recovery drafts and external changes are recorded separately. Repeated content shares a blob. Versions of any age stay until the workspace's History reaches its size limit, then the oldest go first. A file's newest version, its newest version on disk and an unsaved draft that no later save replaced always stay. A deleted file's versions go oldest first like any other. Settings → General → History limits overrides the History, editor undo, Recent Operations, Trash and External changes limits for the profile. Lowering a limit drops the excess at once.

### Clarification 7. References and moves

The [reference index](../src/main/reference-index/BLOCK.md) records Markdown links, wikilinks, HTML references and spatial file nodes. In-app moves can update links. External moves use a unique matching pair of deletion and creation events within the configured size and time limits. Broken References lists unresolved or ambiguous links and available repairs.

### Clarification 8. Undo

Open editor stacks and inactive snapshots share one estimated memory budget per workspace (`editorHistoryMaxBytes`). Inactive snapshots are evicted in storage order, then mounted stacks in order of last update. No editor limits undo by step count. CodeMirror measures its serialized stack under pressure and trims oldest undo and furthest redo. Monaco resets the whole affected stack. Rich uses a depth cut on large stacks and resets history when a cut cannot meet the budget. Switching back requires matching path and text. Text view also checks line endings. Selecting an editable file in the tree or tab strip targets that file for Undo and Redo. Split panes using the same editor for the same Markdown file share its history. Editors maintain local text undo. Page and Canvas documents maintain spatial undo that clears on external reload. Recent Operations lists workspace actions such as moves, restores, link repairs and linked task creation. History shows recorded versions from both the app and external changes.

## 4. Source directories

The [repository layout](../ARCHITECTURE.md#3-repository-layout) maps directories to processes, shared code, scripts and test inputs.

### Block Inventory

Each block links to its local `BLOCK.md`. The process column identifies the source directory.

| Block | Process | Job | Reference |
| :--- | :--- | :--- | :--- |
| `access` | main | Workspace registry validation, recovery, root grants and path containment | [Details](../src/main/access/BLOCK.md) |
| `workspace-scanner` | main | Initial listing, shared content pass and reconciliation after watcher startup or recovery | [Details](../src/main/workspace-scanner/BLOCK.md) |
| `watcher` | main | Recursive subscriptions, change filtering, retries and live update status | [Details](../src/main/watcher/BLOCK.md) |
| `write-path` | main | Workspace file operations, version checks, History hooks and worker-based file inspection | [Details](../src/main/write-path/BLOCK.md) |
| `rich-docs` | main | Word (`.docx`) and RTF documents read and written as Markdown by `write-path` for Rich/Markdown editing | [Details](../src/main/rich-docs/BLOCK.md) |
| `history` | main | Content-addressed versions, JSONL logs, baseline seeding, duplicate detection, size limit | [Details](../src/main/history/BLOCK.md) |
| `operation-stack` | main | Workspace undo and redo with revision checks | [Details](../src/main/operation-stack/BLOCK.md) |
| `buffer-store` | renderer | Open buffers, dirty state, Auto-Save, manual saves, reverts, reloads and conflicts | [Details](../src/renderer/buffer-store/BLOCK.md) |
| `file-tree` | renderer | Virtualized tree state, expansion memory, sort order and manual order, pins, multi-selection, keyboard shortcuts; CRUD via `write-path` / `operation-stack` | [Details](../src/renderer/file-tree/BLOCK.md) |
| `code-view` | renderer | Monaco source editor, formatting, CodeMirror fallback and board code cards | [Details](../src/renderer/code-view/BLOCK.md) |
| `conflict-bar` | renderer | Accept Disk / Keep Mine, fatigue collapse, whole-file normalization diffs | [Details](../src/renderer/conflict-bar/BLOCK.md) |
| `history-view` | renderer | Version list, Monaco diff, Restore, Deleted Files | [Details](../src/renderer/history-view/BLOCK.md) |
| `app-shell` | renderer | Composition root: Workspace tree/split-panes or Notebook Binder sidebar, pane views, commands, context menus, and dialogs | [Details](../src/renderer/app-shell/BLOCK.md) |
| `media-protocol` | main | `canvas-file://` streaming with HTTP Range for images, video, audio, fonts, and PDFs (granted paths only); PDF viewer page for reading places | [Details](../src/main/media-protocol/BLOCK.md) |
| `canvas-document` | renderer | `.canvas` and `.page` JSON Canvas 1.0 load/save and per-document command-object undo | [Details](../src/renderer/canvas-document/BLOCK.md) |
| `whiteboard-view` | renderer | Canvas boards and Notebook Pages backed by the same spatial document | [Details](../src/renderer/whiteboard-view/BLOCK.md) |
| `reference-index` | main | Incoming and outgoing references, link rewrites and external move detection | [Details](../src/main/reference-index/BLOCK.md) |
| `broken-references` | renderer | Broken References panel: broken/ambiguous links and board file nodes, suggestions, one-click repair | [Details](../src/renderer/broken-references/BLOCK.md) |
| `md-bridge` | shared | mdast ↔ ProseMirror schema, serializer handlers, block-range patcher, link extraction | [Details](../src/shared/md-bridge/BLOCK.md) |
| `pane-layout` | renderer | Split/tab layout model, Zen mode, session restore | [Details](../src/renderer/pane-layout/BLOCK.md) |
| `view-renderers` | renderer | `(filePath, viewMode)` → renderer registry, view routing/labels (`rules.ts`), `KanbanView`, `FormatToolbar`, `active-format`, Data/Media studios, and PDF/EPUB reading places and bookmarks | [Details](../src/renderer/view-renderers/BLOCK.md) |
| `theme-engine` | renderer | Theme tokens, interface presets, sidebar modes, keymaps and Settings (Display, Features, General, AI and Sync) | [Details](../src/renderer/theme-engine/BLOCK.md) |
| `command-palette` | renderer | Commands, runtime keymap overrides, and command/file palettes | [Details](../src/renderer/command-palette/BLOCK.md) |
| `rich-editor` | renderer | ProseMirror surface over `md-bridge` (for `.docx`, `.rtf`, and whiteboard inline text cards), with `md-bridge` in a worker | [Details](../src/renderer/rich-editor/BLOCK.md) |
| `markdown-view` | renderer | CodeMirror live preview over a note's buffer (default for `.md`/`.markdown`/`.mdx`, switchable on `.docx`/`.rtf`/`.kanban`, plus entered note cards), Properties form, table tidying | [Details](../src/renderer/markdown-view/BLOCK.md) |
| `web-sandbox` | main | Page and inline frames, local asset scope, file and API grants, overlays and frame navigation | [Details](../src/main/web-sandbox/BLOCK.md) |
| `web-view` | renderer | Live Web panes and cards with per-mount frames, permissions and reloads | [Details](../src/renderer/web-view/BLOCK.md) |
| `text-index` | main | Worker-based BM25 search, failure recovery and pending request cleanup | [Details](../src/main/text-index/BLOCK.md) |
| `sync` | main | Manual paired or cloud-folder sync, cloning and independent Nearby transfers | [Details](../src/main/sync/BLOCK.md) |
| `agent-support` | main | Workspace instructions and optional session-scoped MCP tools | [Details](../src/main/agent-support/BLOCK.md) |
| `llm` | main | Ollama and OpenAI-compatible requests, task configuration and model filtering | [Details](../src/main/llm/BLOCK.md) |
| `context-bundler` | main | Structured LLM Markdown bundles from notes, folders, and board card selections | [Details](../src/main/context-bundler/BLOCK.md) |
| `search-view` | renderer | Saved-text queries, snippets, indexing state and Retry | [Details](../src/renderer/search-view/BLOCK.md) |
| `links-panel` | renderer | Incoming links, outgoing links and board edges in the sidebar | [Details](../src/renderer/links-panel/BLOCK.md) |
| `note-view` | renderer | Markdown and HTML files as formatted HTML in the Reader, Wiki, Docs and Print templates, with layout-specific navigation, code examples, highlights, backlinks and AI tasks | [Details](../src/renderer/note-view/BLOCK.md) |
| `terminal-host` | main | Shell selection and terminal sessions using `node-pty` | [Details](../src/main/terminal-host/BLOCK.md) |
| `terminal-view` | renderer | Terminal tabs, session registry and `xterm.js` view | [Details](../src/renderer/terminal-view/BLOCK.md) |

## 5. Process boundaries

1. The renderer runs with sandboxing and context isolation enabled and Node integration disabled. Main accepts IPC from the app window’s top-level frame.
2. The Web sandbox restricts navigation and validates requests against the current page grants.
3. A Canvas board routes input to the entered card. Page embeds use a shield during drags and resizes.
4. File views expose the operations supported by their format and current access state. SQLite inspection is read-only.
5. The renderer holds unsaved buffers. Main handles disk access, watching, History and worker lifetimes.
6. `src/main/schemes.ts` registers `canvas-file` and `workspace-web` together.
7. The terminal host selects the shell, arguments, environment and workspace directory.
