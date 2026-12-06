# Notes App Vision — The God Doc

This is the authoritative vision and architecture document for **Notes App** (working name), a new local-first, AI-native **Note-Taking & Interactive Workspace**.

Notes App is a separate application from **StrataCanvas** (`graph_app`), the existing whiteboard app, which continues on its own. Notes App is built fresh in its own repository and ports selected StrataCanvas code by copying it (Section 2). It does not migrate StrataCanvas projects, read its files, or share state with it, and StrataCanvas changes do not flow into it.

Per-phase work lives in `docs/phases/` (one doc per phase — together they are the Technical Specification). Start at `docs/README.md` for the read order, document precedence, and staging status. Code paths in these docs are relative to the repository root; links between docs are relative links.

`ARCHITECTURE.md` does not exist yet. Phase 0 creates it from Section 5, and every later phase keeps it current.

---

## 1. Core Goals & Non-Negotiables

1. **Notes First, AI-Ready Always:** One place for all project and work notes, editable inside this app or any external editor/CLI, designed from day one to feed cleanly into LLMs and let AI agents co-edit the folder.
2. **Never Force Raw Markdown on the Reader:** Plain files on disk, formatted presentation on screen. Keep `.md` compatibility because tools and LLMs speak it, **but never show raw `#` / `**` syntax away from where you are typing, and no clunky Source/Preview split-brains** (inspired by *Zim Wiki*). The editor holds the file's own text and hides its syntax except under the caret (Phase 8 decision 3), so what you see is never a converted copy of the file.
3. **First-Class Live HTML, CSS, and JS:** Render real interactive web pages, mini-tools, and visualizations natively. In whiteboard mode, web pages, PDFs and videos run live in their cards down to a far zoom-out (`liveCardZoom`), taking input only when entered (Phase 5 decisions 26–29). Boards hold a handful of live cards, not hundreds. Every page runs sandboxed to its own folder, with no network access (Phase 5 decision 7).
4. **Feels Like a Tool, Not a Web Page:** The app answers the moment you touch it and never makes you wait to start thinking. Typing, panning, and opening files are sacred: nothing (autosave, indexing, watching, live cards) is allowed to get between your hand and the screen. A feature that makes the app feel heavier is not finished, however complete it is. When two designs work, pick the one that keeps the main thread free. "Feel" is judged against the Performance Budget below, and a missed budget is a bug.
5. **Modular Viewports & Deep Customization:** Decouple the *display pane* from the *underlying file* so multiple panes and splits in the app window can show different files—or different views of the same file—at once, paired with real theming and layout control (inspired by *Doom Emacs* & *QOwnNotes*).
6. **Simple, Complete File Operations:** Full create, move, rename, update, delete (to OS Trash), and copy/duplicate directly from the workspace file tree—no SSH, cloud sync daemons, or bloated automation pipelines.
7. **Live File Tree:** Unrestricted folder hierarchy that updates automatically when external tools or LLMs add, move, or edit files.
8. **Plain-File Storage & Relationships (No SQLite):** Store notes, whiteboards, and links in plain human- and AI-readable files that preserve relationships on disk without locking anything inside SQLite or binary blobs.
9. **Single Source of Truth, Trusted Edits:** Single-user + local AI agents. No multiplayer CRDTs, no read-only lock hoops on external files, and no over-engineered diff/merge knots—files on disk are trusted truth. Two rules replace the lock: the app never writes a file you did not edit, and it never overwrites a disk change it has not seen.
10. **AI-Readable Infinite Whiteboard:** Spatial boards supporting notes, workspace files, live web pages, PDFs, images, labeled arrows, sections, and colors, stored in a clean JSON format an LLM can both read and generate.

**Non-Goals:** Agents working on this app do not build any of the following, and treat a design that drifts toward them as wrong:
- **Sync or cloud storage.** The folder is the storage. Moving it between machines is the user's business (git, a sync tool, a USB stick).
- **Mobile or web versions.** Desktop Electron only.
- **Multi-user collaboration.** No CRDTs, presence, sharing, or accounts.
- **A plugin system or marketplace.** Extensibility comes from building blocks and the file formats, not third-party code loaded at runtime.
- **A database.** No SQLite or embedded store, in the workspace or app data. History uses plain files and JSONL logs.
- **An IDE.** Monaco is for editing files. No debugger, build runner, or language-server integration. A plain terminal tab is in (Phase 7): a shell in the workspace folder, nothing wired to it.
- **Multiple OS windows (v1).** One app window. Buffers live in the renderer (Section 5), so a second window would split them; revisit only by first moving buffer authority to the main process.
- **StrataCanvas import.** Notes App does not read `.stratacanvas.project.json` or any other StrataCanvas state.
- **Browsing live external websites.** Web content is local HTML in the workspace. Links to external sites open in the system browser.
- **Built-in AI chat or model hosting.** Agents work from outside through the files and the optional MCP bridge. The app makes their work visible and safe; it does not run them.

**Design Philosophy: Building Blocks**

The app has one philosophy: it is assembled from building blocks. Every feature in this document is one block, or a composition of existing blocks.

- **One block, one job.** A block (file tree, buffer store, watcher, history, pane layout, a view renderer, the web sandbox, the reference index) has a single responsibility and owns its own state. If describing a block needs the word "and," it is two blocks.
- **Blocks talk only through contracts.** A contract is the block's typed API, its events, and its IPC channels. No block imports another block's internals or reads another block's state directly.
- **Every block has a short definition file** (`BLOCK.md` in the block's source folder, Section 5): purpose, contract, dependencies, the Performance Budget rows it is responsible for, and its tests. An agent working on a block reads that file and the contracts it uses, not this whole document. A BLOCK.md cites config keys and budget row names, never values ("keystroke-to-paint: see `config/budgets.json#keystrokeToPaint`", not "≤ 16 ms") — values live only in `config/` and this document, so numbers never drift between copies.
- **Contracts are written before code.** All contracts live in `src/contracts/` as TypeScript types and IPC channel definitions shared by main and renderer. A block cannot be implemented until its contract exists there. Contracts land at the start of the phase that implements the block, never earlier: a speculative contract would outrank the phase doc meant to shape it. Phase 0 lands contracts only for the blocks Phase 1 implements.
- **Document precedence.** When documents disagree, the winner is, in order: landed contracts in `src/contracts/`, `config/`, and `ARCHITECTURE.md` — these describe what exists — then the phase docs in `docs/phases/` (the Technical Specification), then this document, then any BLOCK.md. Changes flow downward: a decision that changes a contract updates the contract, the phase doc, this document, and any affected BLOCK.md in the same change. Tuning a value in `config/` needs no doc change, since values in this document are initial values only. An agent that finds a contradiction stops and reports it instead of picking a winner itself.
- **Find before inventing.** When a block needs a contract, data shape, or algorithm, search in this order and use the first that fits:
  1. An existing contract in `src/contracts/`.
  2. An established standard (JSON Canvas, CommonMark, mdast, CSS custom properties, the Electron API).
  3. Existing code in this repo, then StrataCanvas (`graph_app`), which already solves several of these problems (Section 2 lists what to port).
  4. A maintained library. Take the part that works, or one that does only what is needed: a dependency that mostly covers features the app will not use is bloat. If the needed part is small, write it (Phase 6 decision 2).
  5. Only then, design a new one, add it to `src/contracts/`, and note in one line what was searched and why nothing fit.
- **Nothing visual or tunable is hardcoded.** Sizes, spacing, colors, fonts, radii, shadows, z-order, animation timing, zoom thresholds, culling margins, debounce intervals, size limits, retention windows, and budget targets all come from config:
  - `config/tokens.json` holds visual design tokens. It compiles to CSS custom properties, and every style references a token. Themes are token overrides.
  - `config/behavior.json` holds behavioral values (autosave debounce, culling margin, low-detail zoom threshold, text size limit, history retention, tombstone window).
  - `config/budgets.json` holds the Performance Budget, read by the `bench/` checks.
  - Code reads config through one typed accessor. Lint rules apply to `src/` and reject exactly three things: pixel lengths in strings or CSS (`12px`) other than `0px` and `1px` hairlines; hex, `rgb()`, and `hsl()` colors; and numeric literals other than `0` passed as the delay argument of `setTimeout`, `setInterval`, `requestIdleCallback`, or the project's `debounce`/`throttle` helpers. Other numbers (array indexes, `1024`, HTTP status codes, SVG path data) are not tunables and are not linted. Tests, `scripts/`, `bench/`, and `fixtures/` are exempt.
  - User data is not config: a card's position and size on a board belong to the `.canvas` file. Defaults for new cards come from config.
  - Numbers stated in this document are initial config values, not constants. The **Initial Config Values** table below lists every behavioral key. Visual values are not specified here: Phase 0 seeds `tokens.json` from StrataCanvas's `src/index.css` (colors, font stacks, spacing, radii, shadows) as one dark and one light theme.

**Design Touchstones:**
- **[AFFiNE](https://github.com/toeverything/AFFiNE):** Seamless fluidity between structured Document ("Page") mode and spatial Whiteboard ("Edgeless") mode, modern rich-block editing polish, and visual frames/connectors—capturing that UX while replacing AFFiNE's opaque CRDT/SQLite storage with plain, AI-readable files.
- **[QOwnNotes](https://github.com/pbek/QOwnNotes):** Plain-text file ownership, fast panel/tree workflow, zero lock-in.
- **[Zim Wiki](https://zim-wiki.org/):** Plain files on disk rendered and edited directly as clean, formatted documents with effortless wiki linking—no raw markup clutter.
- **[Doom Emacs](https://github.com/doomemacs/core):** Buffers vs. windows/panes model, keyboard-first speed, zero bloat, and deep theme/UI customizability.

**Performance Budget:** Measured by `npm run bench` on the reference machine (Chris's main dev machine, a MacBook Pro since 2026-12-04; its hardware is recorded in `bench/README.md`) against `bench/`, a generated workspace described in the Bench Workspace table below. Budgets are local gates, not CI gates; CI runs correctness tests only. Every phase is checked against these numbers before it counts as done. Each phase doc names the rows it owns, and the phase that owns a row adds the probe that measures it. The budgets below are the initial values and the optimization target; since Phase 4, `config/budgets.json` holds relaxed current values until an optimization phase is planned (Phase 4 decision 14).

| Row | Interaction | Budget |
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

**Bench Workspace:** Generated by `scripts/generate-bench.ts` from a fixed seed, so two runs produce identical trees. The board is written directly as JSON Canvas, so it exists before the app can open boards.

| Content | Initial spec |
| :--- | :--- |
| Notes | 10,000 `.md` files in folders nested up to 8 deep. Sizes: 90% under 10 KB, 9% 10–100 KB, 1% 100 KB–2 MB. Average 3 relative links per note; 5% with frontmatter, 5% CRLF, 1% with BOM, 2% with non-ASCII text (CJK, emoji, em dashes) |
| Board | One `bench.canvas`: 1,000 nodes (600 text, 280 file nodes pointing at notes and media, 20 pointing at the HTML pages' JS and CSS files, 20 pointing at HTML pages, 80 groups), 800 edges, 200 of them labeled |
| HTML pages | 20 pages, each in its own folder with one CSS and one JS file; 5 run a continuous animation |
| Media | 50 MB total: PNG, JPEG, and SVG images, 5 PDFs, 1 short MP4 |

**Initial Config Values (`config/behavior.json`):**

| Key | Initial value | Meaning |
| :--- | :--- | :--- |
| `autosaveDebounceMs` | 500 ms | Quiet time after the last edit before autosave |
| `richSaveDebounceMs` | 250 ms | Quiet time after a rich-editor edit before the worker serializes it into the buffer (Phase 4 decision 4); autosave's own debounce follows |
| `closeFlushTimeoutMs` | 2 s | Longest the window waits for pending autosaves when it closes |
| `textSizeLimitBytes` | 2 MB | Larger files open in Code/Raw read-only and are not versioned or indexed |
| `watcherIgnoreGlobs` | `.git`, `node_modules`, `dist`, `dist-*`, `build`, `out`, `target`, `.next`, `__pycache__`, `.venv` | Paths the watcher and scanner skip |
| `renameRetryCount` / `renameRetryBackoffMs` | 5 / 50 ms, doubling | Windows atomic-rename retry |
| `conflictFatigueCount` / `conflictFatigueWindowMs` | 3 / 60 s | Conflicts on one file within the window collapse the bar to the header indicator |
| `conflictQuietMs` | 30 s | No external write for this long restores the full bar |
| `historySessionIdleMs` | 2 min | A gap this long ends an editing session |
| `historySessionIntervalMs` | 5 min | At most one version per interval inside a session |
| `historyFullRetentionDays` / `historyDailyRetentionDays` | 7 / 90 | Keep all versions, then one per day |
| `historyMaxBytes` | 1 GB | Total history cap, oldest evicted first |
| `tombstoneWindowMs` | 3 s | Delete-then-create window for external move detection |
| `tombstoneMinBytes` | 64 bytes | Files at or below this size never match as moves |
| `largeFileHashEdgeBytes` | 64 KB | Head and tail size hashed for large binaries |
| `cullingMarginPx` | 400 px | Canvas mount margin around the viewport |
| `lowDetailZoom` | 0.35 | Below this zoom, cards render placeholders |
| `liveCardZoom` | 0.175 | Below this zoom, live cards (pages, PDFs, video, YouTube) render placeholders too; half of `lowDetailZoom` (Phase 5 decision 27) |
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
| `treeDoubleClickMs` | 600 ms | A tree double-click within this of its first click puts back the tab that click replaced (Phase 3 decision 1) |
| `fontScaleRange` | 0.75–1.5 | Range of the Settings font-size scale |
| `keymap` | Mod+P open file, Mod+Shift+P commands, Mod+S save file, Mod+Alt+S save all, Mod+\ / Mod+Shift+\ split right / down, Mod+W close tab, Ctrl+Tab / Ctrl+Shift+Tab next / previous tab, Mod+1–4 focus pane, Mod+E toggle view, Mod+Alt+Z Zen, Mod+Alt+T theme, Mod+, settings, Ctrl+` new terminal, Mod+Shift+F search, Mod+Shift+E focus tree | Default hotkey per command id |
| `terminalShell` | empty | The terminal's shell; empty: PowerShell on Windows, the login shell elsewhere (Phase 7 decision 3) |
| `terminalMaxSessions` | 8 | Most terminal shells running at once (Phase 7 decision 5) |
| `terminalScrollback` | 5000 lines | Lines a terminal keeps above the screen |
| `bundleMaxBytes` | 400,000 bytes | Size past which a context bundle cuts its linked files to excerpts; the starting files stay whole (Phase 6 decision 10) |
| `webReloadDebounceMs` | 100 ms | Quiet time after a Live Web page's files change before it reloads, and before unsaved buffer text is pushed to it (Phase 5 decisions 2, 6) |
| `binaryChunkBytes` | 64 KB | Chunk size read at a time by the binary and hex inspector |
| `archivePreviewLimitBytes` | 1 MB | Largest uncompressed entry previewed inline from an archive or Office container |
| `sqliteMaxRows` | 500 | Default row limit returned per SQLite table or read-only query preview |
| `canvasSnapPx` | 8 px | Screen-pixel snap threshold for smart alignment guides on boards |
| `canvasCloneOffsetPx` | 32 px | World-unit offset applied when duplicating or pasting board cards |
| `presentationStepMs` | 280 ms | Camera flight duration when stepping between frames in Canvas Presentation Mode |

**Where the Effort Goes:** Obsidian already covers plain Markdown vaults, a live file tree, split panes, and JSON Canvas (Obsidian created the format). Matching it there is table stakes, not the point. Design and build time should concentrate on what Obsidian does not do: live HTML cards on boards, notes that agents and you edit safely at once, and the LLM context tools.

---

## 2. What to Port from StrataCanvas

Porting means copying the code into this repo and adapting it to the contracts. StrataCanvas paths below are in `graph_app`.

| StrataCanvas source | Becomes | Phase |
| :--- | :--- | :--- |
| `package.json` scripts, `tsconfig.json`, `tsconfig.electron.json`, `vite.config.ts` (including its CSP injection), `src/monacoSetup.ts` | Build and dev setup | 0 |
| Window hardening in `electron/main.ts` (sandbox, context isolation, IPC answers top frame only, no navigation or child windows, permission denials, "open in default application" confirmation) | `src/main/` app bootstrap | 0 |
| `electron/access.ts` and `src/__tests__/access.test.ts` (granted folders and files, symlink resolution) | `access` block | 1 |
| Atomic write and `mtime` check in `electron/main.ts` | Seed of `write-path` | 1 |
| `canvas-file://` protocol with HTTP Range in `electron/main.ts` | `media-protocol` block | 2 |
| `InfiniteCanvas.tsx`, `CanvasNode.tsx`, `ConnectorLayer.tsx`, `cards/`, `utils/geometry.ts` (local-state pan/zoom, culling, low-detail placeholders, stable props, mount-only-the-entered-card) | Whiteboard View | 2 |
| `cards/file/registry.tsx` | Seed of the `view-renderers` registry | 3 |

Measure ported canvas code against the Performance Budget before assuming it meets it.

**Lessons from StrataCanvas (do not repeat):**
1. The whiteboard was the root of the app, so a file could only be viewed by placing it on a board.
2. Editing Markdown dropped into raw Monaco source.
3. `DOMPurify` stripped `<script>`, `<style>`, `<link>`, `<form>`, `<iframe>`, and inline styles, so `.html` files were dead.
4. The tree scanned to depth 4, rendered every folder expanded with no virtualization, needed manual refresh, and watched only open files with one `fs.watch` each.
5. One 1,876-line store mixed buffers, tree, search, and geometry; all boards and inline notes lived in one hidden project JSON; files from outside the app opened read-only.

---

## 3. Architectural Clarifications & Proposed Decisions

### Clarification 1: Solving "I Hate Markdown" Without Breaking LLM Compatibility
- **The Problem:** Markdown won because scripts, `git`, and LLMs parse it effortlessly—not because humans enjoy reading `###`, `**bold**`, and `[links](path)` in monospace text.
- **The Proposal (Separate Storage from Presentation):**
  - **UI Experience (Live Preview by Default):** Every note opens and edits in the **Markdown view**, a CodeMirror editor over the file's own text, styled as a document: sized headings, quotes and callouts, bullets, checkboxes, tables, code blocks, inline images, and links and `[[wikilinks]]` shown by their text (Phase 8 decisions 2, 3). Syntax marks show only where the caret is: the block marks of the lines it touches, the inline marks of the element it touches. Typing `[[` searches the workspace and inserts a standard relative link, per Clarification 7. *Code* in the pane header shows the plain source in Monaco. *Rich*, a ProseMirror document editor over md-bridge (Phase 4), stays switchable for `.md` until the Markdown view converts pasted HTML (Phase 8 decision 6).
  - **On-Disk Format:** The file on disk is the document. An edit changes exactly the characters you typed, in the file's own style; nothing is parsed into another model and serialized back. `.txt` opens in the same view as plain wrapped lines. `.html` is never edited as a note: it opens in Live Web View, with Code/Raw View for its source (Clarification 3).
  - **Why this wins:** Agents write notes as often as you do. A view over the text itself opens every note the same way, whatever wrote it, and can never rewrite a block you did not touch, while Claude/Gemini/CLI agents read and write standard, low-token files directly in your folder with zero conversion layer. Whenever a note needs custom layout, CSS, or interactive widgets beyond prose, you create an `.html` file instead.
  - **The Rich editor's round trip.** The rules below (the pipeline, its gates and the write-safety rules) govern Rich, md-bridge's rewrites in main, and board text cards. The Markdown view needs none of them beyond the general rules (write only on user edits, line endings and encoding preserved, external reloads keep your place), because it edits the text itself (Phase 8 decision 4).
  - **Serialization Pipeline (Named and Prototyped First):** ProseMirror does not ship a Markdown serializer, and the stock `prosemirror-markdown` round-trip does not cover tables, task lists, or callouts. The editor is built on a `remark`/mdast-based bridge: parse `.md` to mdast, map mdast into the editor schema, and serialize back through `remark-stringify` with custom handlers for the extended nodes. This pipeline is the highest-risk dependency in this document — the entire zero-markup premise stands or falls on round-trip fidelity. Phase 4 therefore starts with a standalone round-trip prototype over a fixture corpus (tables, nested and tight/loose lists, task lists, callouts, footnotes, raw HTML blocks, setext headings, reference links, frontmatter), and editor work begins only once the prototype passes two gates on every corpus file:
    - **Semantic gate:** parse, serialize, and parse again yields a structurally equal mdast — same node tree, zero dropped or altered nodes, ignoring `position` offsets, which always shift after re-serialization. Comparing raw mdast including `position` fails trivially and is a bug in the gate, not in the serializer. Byte-identical output is not the goal; `remark-stringify` always normalizes, and block-range patching is what keeps untouched bytes intact. One equivalence is allowed: inline marks covering exactly the same text compare in any nesting order (`_**a**_` equals `**_a_**`), because the editor stores marks as a set.
    - **Patch gate:** an edit to any single block changes only that block's bytes in the saved file.

    That corpus then becomes Phase 4's regression suite. Remark is also the right base for patching: every mdast node carries `position.start.offset` and `position.end.offset`, which are the ranges block-range patching needs. These offsets are UTF-16 code-unit indexes into the decoded JS string, not UTF-8 byte offsets. Patching runs on the decoded string (BOM stripped and recorded first) and the result is re-encoded; never slice a `Buffer` with mdast offsets. After every save, stored block ranges are recomputed from the saved text, because a patched block shifts every block after it.
- **Write Safety (Ships With the Editor, Not After It):** Converting the editor's document back to Markdown normalizes formatting: list markers, emphasis characters, table padding, blank lines, HTML blocks, reference links, frontmatter. Without guards, opening an agent-written note and letting autosave run would rewrite it even though you never typed. With the read-only lock gone, these rules keep files intact:
  - **Write only on user edits.** A buffer becomes dirty only from a transaction you made. Loading, parsing, and normalizing never mark it dirty.
  - **Block-range patching on save.** "Write only on user edits" protects a file you only open. It does not protect a file you edit once: re-serializing the whole document would reformat every block (bullet style, table padding, emphasis characters) and turn a one-word change into a whole-file diff. So each top-level block keeps the byte range it came from. On save, blocks you did not touch are written back as their original bytes, and only blocks you edited are re-serialized. A one-line edit produces a one-line diff.
  - **Block-range fallback rule.** Some saves cannot be expressed as replacing the bytes of the blocks you edited: edits that change block structure (merging two paragraphs, moving a list item into another list), blocks whose serialization depends on their parent (a list item's marker and indent, a list switching between tight and loose), edited blocks containing reference-style links or footnote references whose definitions live in another block (often at the end of the file), and edits to those definitions. For those, the save patches the smallest enclosing block that covers the change. Every candidate patch is re-parsed and must match the whole-file serialization before it is written, so a patch that verifies is kept even in these cases: an edit inside a list or unpadded table rewrites only the changed items or rows, a cross-block definition does not by itself force a wider patch, and a patch that would merge with a neighbour (two lists with the same bullet) re-serializes that one neighbour. If no enclosing block below the document root works, that save falls back to whole-file re-serialization, and instead of writing silently the save path shows the resulting whole-file diff in the same bar used for disk conflicts, so a normalization sweep never lands unseen.
  - **Line endings and encoding are preserved.** A CRLF file stays CRLF, and a BOM stays if one was there.
  - **Raw fallback only for real loss.** The note opens in Raw view with a banner only when it contains constructs the rich schema cannot represent at all. Harmless syntax variation never triggers it, since untouched blocks are never re-serialized. This applies to `.md`, the only format the rich editor opens since Phase 8 decision 6; the Markdown view has no fallback, since it shows the text itself.
  - **Preserve what the editor does not model.** Frontmatter is held aside and written back byte-for-byte. Unknown blocks (raw HTML, footnotes, anything outside the schema) become opaque raw nodes instead of being dropped.
  - **External reloads keep your place.** When the file changes on disk and the buffer has no unsaved edits, the buffer store emits `{ oldContent, newContent }` and each open editor applies it as a minimal diff. The Markdown view applies it as one CodeMirror change outside undo history, and the rich editor as a ProseMirror transaction with `addToHistory: false`, so cursor position and undo history survive. Monaco cannot keep an undo stack consistent across edits it did not record, so a Code/Raw View keeps cursor and scroll position and clears its undo stack.

### Clarification 2: Real HTML / CSS / JS Execution + Live Board Cards
- **The Problem:** Web pages in your notes shouldn't be sanitized HTML fragments—they should run real CSS, ES modules, interactive charts, D3/Canvas/Three.js, and local multi-file assets (`./styles.css`, `./app.js`).
- **The Proposal:**
  - **Dedicated `workspace-web://` Sandbox Protocol:** Register a second custom Electron protocol and render each page in `<iframe sandbox="allow-scripts">` with **zero** preload/IPC access to Node or `window.canvasAPI`. Relative imports (`<link href="./style.css">`, `<script type="module" src="./main.js">`, local images/JSON) resolve naturally just like a local web server.
  - **Threat Model:** HTML in the workspace is untrusted. Agents write files and pages get downloaded. A page that can read the whole workspace and reach the network can send every note somewhere else. The rules:
    - **Scope per page, enforced by a capability token.** Every request from a sandboxed frame arrives with `Origin: null`, and `Referer` is not reliable, so the handler cannot tell which page sent a request by inspecting it. Instead, each frame mount gets a random token carried as the first path segment on one shared host: `workspace-web://page/<token>/index.html`. One host makes every page the same site to Chromium, so all page frames share one renderer process; each sandboxed frame still has its own opaque origin. Root-absolute URLs (`/style.css`) therefore do not resolve; relative ones do (Phase 5 decision 1). The main process maps the token to `{ entryFile, rootDir: dirname(entryFile), loadedFiles }`. Paths resolve only inside `rootDir`, `../` collapses at the root, and a page cannot guess another page's token. Tokens live in memory, are revoked when the frame unmounts, and are never saved.
    - **Root-level pages get no siblings.** If `dirname(entryFile)` is the workspace root, the page's scope is `entryFile` alone: it loads nothing else. Multi-file pages live in a subfolder.
    - **Consequence to keep:** A page cannot load `../shared/style.css`. Shared assets go inside the page's folder or are copied there. This is the scope rule working as intended; do not widen `rootDir` to make such a page work.
    - **CSP from the protocol handler.** Every `workspace-web://` response carries `Content-Security-Policy: default-src workspace-web: data: blob: 'unsafe-inline'; form-action 'none'; sandbox allow-scripts`. Local fetches and imports work (the handler still enforces scope) and nothing reaches the network. The `sandbox` directive would give a page loaded as a top-level document the same opaque origin as a sandboxed frame (Phase 5 decision 4).
    - **Unsaved edits are served.** While a page is mounted, the unsaved text of open buffers in its folder is served in place of the files, so the page follows typing before autosave (Phase 5 decision 2).
    - **Pages are local only (v1).** No page reaches the network and none can be granted it; a library a page needs is copied into its folder. A per-file network grant is a later item (Phase 5 Notes).
    - **The origin stays opaque.** Never add `allow-same-origin`. Without it the frame's origin is `null`, so module scripts and `fetch()` are CORS requests. Register the scheme with `standard`, `secure`, `corsEnabled`, and `supportFetchAPI` privileges in the same `registerSchemesAsPrivileged` call as `canvas-file` (Electron allows only one call), and return `Access-Control-Allow-Origin: *` on in-scope responses. An opaque origin has no storage: `localStorage`, `sessionStorage`, IndexedDB, and cookies throw `SecurityError`. Pages that need persistence are out of scope for v1.
    - **No navigation out.** The main process blocks any frame navigation away from the page's own token (`will-frame-navigate`), and nothing is handed to the system browser for now (Phase 5 decision 8). The sandbox never gets `allow-popups`, so `target="_blank"` and `window.open` do nothing. The app's own CSP gains `frame-src workspace-web: http: https:` (and `canvas-file:` for PDFs, Phase 5 decision 19): the two web schemes are there only so a link click reaches main's check, which cancels it, instead of being blocked by Chromium first and turning the page into an error page. The renderer stays offline otherwise, apart from YouTube embeds on boards (Phase 5 decision 35). Pages are denied every permission.
    - **Hotkeys reach the app.** A key pressed in a page frame never reaches the app window's own listeners, so main matches the keymap for page frames and forwards the hotkeys (Phase 5 decision 9).
  - **Smart Lifecycle on the Infinite Whiteboard:**
    - **In a Workspace Pane:** Runs live and interactive continuously (and auto-reloads when any file it loaded changes, on disk or in an unsaved buffer).
    - **On an Infinite Whiteboard:** Every HTML card runs its page live in the same Live Web frame (same token, scope, CSP and hot reload), as do PDF, video and YouTube cards, down to `liveCardZoom`, half of `lowDetailZoom`. Live content takes input only while its card is entered. A card leaving the mounted area (viewport plus `cullingMarginPx`) unmounts, so a page reloads and a video restarts when you pan back; an entered card stays mounted wherever it is. All page frames share one renderer process. No snapshots: boards hold a handful of live cards, not hundreds (Phase 5 decisions 26–31).

### Clarification 3: Decoupling Buffers from Viewports (The Doom Emacs Split Model)
- **The Problem:** In StrataCanvas, viewing a file required creating a card on a canvas, and the expanded view was a modal over one card.
- **The Proposal:** Split the app architecture into **three clean layers**:
  1. **Workspace & File Buffer Store:** Owns the folder tree, file watching, and one shared in-memory `FileBuffer` per open file path. Buffers live in the renderer; watching, writing, and history live in the main process (Section 5).
  2. **Viewport Layout Engine (The "Display Portion"):** The center of the app is a recursive split-pane layout (1 pane, side-by-side splits, stacked splits, tabs per pane, Zen mode) inside the one app window.
  3. **View Renderers:** Any Viewport simply renders `(filePath, viewMode)`:
     - **Markdown View** (`.md`, `.txt`): the file's text with a live preview (Phase 8)
     - **Rich Note View** (`.md`, switchable): the ProseMirror document editor (Phase 4)
     - **Live Web View** (`.html` + `.css` + `.js`)
     - **Code / Raw View** (Monaco editor for `.js`, `.css`, `.py`, `.ts`, `.json`, or raw source of `.md`/`.html`)
     - **Data / Media View** (CSV table, PDF viewer (Chromium's built-in viewer in a `canvas-file://` frame, Phase 5 decision 17), Image/SVG, Video/Audio)
     - **Whiteboard View** (`.canvas` infinite spatial board)
  - **Default view by extension:** `.md` and `.txt` → Markdown; `.html` → Live Web; `.canvas` → Whiteboard; media, PDF, and `.csv` → Data/Media; any other text file → Code/Raw. Any text file can be switched to Code/Raw from the pane header, and `.md` to Rich Note.
  - **Result:** Clicking a note in the file tree opens it immediately in the active pane. Splitting a pane lets you edit `app.js` in Monaco on the left while watching `index.html` hot-reload live on the right—or keep an architecture `.canvas` open on one side while writing a note on the other.

### Clarification 4: Why We Skip CRDTs, SQLite, and Standalone Localhost Daemons
*Note: The earlier Gemini brainstorm suggested a localhost browser daemon + in-memory Yjs CRDT merge layer. We are explicitly **rejecting** both in favor of a simpler design with fewer moving parts:*
- **Keep Electron Desktop (No Mandatory Localhost Server):** Electron's Main Process *already* gives us a local Node process, native OS Trash, zero-copy media protocols, and multi-window support without browser tab clutter or port conflicts.
- **No CRDTs — Trusted Single Source of Truth:** You are one user working alongside local AI agents. No "external files open read-only" lock (StrataCanvas had one). Use **debounced autosave (`~500ms`) + live recursive folder watching**, under the write-safety rules in Clarification 1:
  - When you type, changes save atomically to disk.
  - **Check `mtime` before every write.** StrataCanvas already does this; port it. If the file changed on disk since the buffer last read it, the write is held and the conflict bar appears. This check is what makes dropping the lock safe while an agent edits the same file.
  - When an LLM or external editor updates a file on disk and the buffer has no unsaved edits, the buffer reloads in place. If the buffer has unsaved edits, a non-intrusive bar offers *Accept Disk / Keep Mine*. Autosave never resolves a conflict on its own.
  - **Conflict-bar fatigue during agent co-editing.** While an agent is actively working a file alongside you, a conflict bar on every save cycle becomes an interruption loop. If conflicts on the same file recur inside a short window, the bar collapses to a quiet indicator in the pane header, and the full bar returns once the file goes quiet. This is safe only because of one rule: whenever a conflict is detected, the unsaved buffer is written to History as `source: "local-unsaved"` before anything else happens. Autosave stays blocked during a conflict, so without that rule your typing would pile up unsaved while the agent keeps writing. With it, nothing you typed can be lost, and every version on both sides is recoverable from the History view.
  - **Watcher:** Replace today's per-file `fs.watch` with one recursive watcher per workspace using `@parcel/watcher` (the watcher VS Code uses), with the ignore globs in `config/behavior.json#watcherIgnoreGlobs`. Keep the existing self-write suppression so the app's own saves don't register as external changes.
  - **Windows atomic writes:** Renaming the temp file over the target fails with `EPERM`/`EBUSY` when another process holds the file open (VS Code, antivirus, the search indexer). Retry the rename (`renameRetryCount`, `renameRetryBackoffMs`) before surfacing an error.
  - **Every mutation goes through the write path.** Create, write, rename/move, copy, and delete all go through `write-path`, so the `mtime` check, history recording, and self-write suppression cannot be bypassed. No other block calls `fs` mutation APIs.
  - **Canonical paths.** Every contract identifies files by workspace-relative POSIX paths (`notes/a/b.md`), NFC-normalized, original case preserved. On case-insensitive file systems (Windows, default macOS), map keys and hashes use the case-folded form, so two paths differing only by case are the same file. Absolute paths and backslashes never cross a contract.
- **No SQLite — Plain-File Relationships + In-Memory Graph:**
  - Relationships live on disk in two plain, portable places: **links/frontmatter inside notes** (standard relative `[label](./target.md)`, see Clarification 7) and **edges inside `.canvas` files**.
  - On workspace open, the `workspace-scanner` block in the main process reads every text file once, off the renderer's main thread. Its consumers seed the history baseline (Phase 1) and build the **in-memory reference index** (Phase 2) and **full-text index** (Phase 6) from that one pass, then update incrementally from watcher events. No consumer scans the folder on its own. That powers workspace-wide search, backlinks, and graph lookups within the Performance Budget, with no SQLite files to drift or corrupt.

### Clarification 5: Whiteboards as Standard `.canvas` Files + First-Class LLM Context
- **One File Per Whiteboard (`.canvas`):** Every whiteboard is a standalone `.canvas` file right inside your folders, following the open **JSON Canvas 1.0** structure (`nodes` + `edges`) with clean optional metadata fields (`x-view` for card display mode, or freehand strokes).
  - Moving or committing a folder keeps notes and boards together.
  - Inline quick-notes/stickies work for scratch thoughts, with a one-click **"Extract to Note File"** button so real notes live in the file tree, not trapped in JSON.
  - JSON Canvas is small, documented JSON, so an agent can read `system-design.canvas` to see every file, note, group, and arrow label, or generate a new `.canvas` file directly on disk. Obsidian opens the same files.
- **Frictionless LLM Feeding:**
  1. **Direct Vault Co-Editing:** Any CLI/IDE AI agent (Antigravity, Claude Code, Gemini CLI, scripts) reads and edits the folder directly while the app reflects changes live.
  2. **One-Click "Bundle Context for LLM":** Right-click any note, folder, or selected group of whiteboard cards to copy (or export) a structured context bundle containing the note text, linked neighbor files, and explicit whiteboard relationship edges—ready to paste or pass into any prompt.
  3. **Optional Local MCP Bridge (Later Phase):** Expose the in-memory link & canvas graph over a tiny optional MCP endpoint from Electron's main process if you want external chat clients querying your workspace semantically.

### Clarification 6: Local File History (The Safety Net for Unlocked Files)
- **The Problem:** With the lock gone, autosave on, and agents editing the folder, a bad agent edit or a wrong *Keep Mine* replaces a file with nothing to go back to. The `mtime` check catches collisions, not bad content. Git does not cover it because nobody commits every 500ms.
- **The Proposal:** The app keeps its own version history for every text file in the workspace, `.canvas` files included, stored in the app data folder so the workspace stays clean.
  - **Storage:** Content-addressed blobs (`history/<workspace-id>/blobs/<sha256>`) plus one append-only log per file (`history/<workspace-id>/log/<sha256-of-canonical-relative-path>.jsonl`) with entries of `{ time, hash, source: "app" | "external" | "restore" | "delete" | "initial" | "local-unsaved", size }`. Identical content is stored once. A rename or move through the write path renames the file's log to the new path's hash, so history follows the file.
  - **Workspace identity:** `<workspace-id>` is a random UUID assigned on first open and recorded in an app-data registry keyed by the workspace's absolute path. Nothing is written into the workspace. Opening an unregistered folder while a registered workspace's path no longer exists offers *Reattach History*, so moving or renaming the folder does not orphan its history.
  - **What gets recorded:**
    - **Before the app writes**, the current on-disk content is recorded if it isn't already the newest entry. Every app write is therefore revertible.
    - **When the watcher sees an external change**, the new content is recorded with `source: "external"`. Agent edits become individual versions you can revert one at a time.
    - **Baseline on workspace open.** The watcher fires after a file has already changed, so a file with no history would lose its previous version on its first external edit. After the startup scan finishes, a low-priority pass records a `source: "initial"` entry for every text file whose content hash doesn't match its newest history entry. It reuses the content `workspace-scanner` already read and runs outside the `indexOnOpen` budget. Until it finishes, unseeded files are exposed.
    - **Before a delete or a link rewrite** (Clarification 7), the old content is recorded.
  - **Coalescing:** Autosave would otherwise create a version every 500ms. Typing in one file with no gap longer than `historySessionIdleMs` counts as one editing session; the session keeps its starting version plus at most one version per 5 minutes. External changes are never coalesced. `local-unsaved` conflict snapshots are your own typing, so they follow the same session rule as app writes — otherwise a long agent co-editing session floods the log exactly when the file is hottest.
  - **Retention:** Keep everything for 7 days, then one version per file per day for 90 days. Cap total history at a configurable size (default 1 GB) and evict oldest first, except that a file's newest entry (often its baseline) is never evicted. The first seed copies the workspace's text into app data, so plan for history to start near the workspace's text size. Files over the 2 MB text limit and binary files are not versioned and have no protection beyond the OS Trash.
  - **UI:** A *History* view per file, opened from the pane header and from the file tree context menu. It lists versions with time and source (*You*, *External*, *Restore*), shows a Monaco diff against the current file, and offers *Restore*. A restore is a normal write, so it is itself recorded and can be undone.
  - **Deleted files:** Trash is still the first recovery path. History also keeps the last version of a deleted file, findable from a *Deleted Files* view in the file tree.

### Clarification 7: Link & Reference Integrity Across Renames and Moves
- **The Problem:** Notes link to files by path and `.canvas` file nodes reference files by path. Any rename or move, from the app, an agent, or Explorer, breaks those references unless something repairs them.
- **One On-Disk Link Format:** Notes store standard relative links (`[label](./target.md)`). They render on GitHub, LLMs read them without special rules, and they never go ambiguous when two files share a name. The editor still offers `[[` as an input shortcut and writes the relative link. `[[wikilinks]]` written by other tools are read and resolved by file name; when the name matches more than one file, the link is shown as ambiguous instead of being guessed.
- **Reference Index (Built in Phase 2):** An in-memory map from each target path to every place that references it: link positions in `.md` files, file nodes in `.canvas` files, and relative `href`/`src` in `.html` files. It updates incrementally from the watcher. Phase 6 builds backlinks and search on this same index instead of adding a second one.
- **Renames and Moves Inside the App:**
  - Before the move, the app looks up every reference to the file (or to anything under a moved folder) and shows the count: *Update 7 links in 4 files*. The default is on; a setting makes it automatic.
  - The rewrite runs as one operation through the normal write path, so it passes the `mtime` check and records history first (Clarification 6). One undo reverts the move and every rewrite together.
  - Links inside `.html` files are listed but never rewritten automatically, since rewriting HTML risks breaking pages.
  - Case-only renames on Windows (`notes.md` to `Notes.md`) go through a temporary name so the file system registers the change.
- **Moves Made Outside the App:**
  - The watcher reports an external move as a delete plus a create. On delete, the app keeps a short-lived tombstone of `{ path, hash, size }`. A create with the same hash within a few seconds is treated as a move and runs the same reference rewrite automatically, with a toast that offers *Undo*.
  - **Empty and tiny files are excluded from tombstone matching.** Every zero-byte file shares one hash, so a delete of `empty-a.md` next to an unrelated `touch empty-b.md` (scaffolding tools and agents do this constantly) would otherwise be misread as a move and rewrite references at the wrong target. Only files above a small size floor match. Copied files and template boilerplate collide the same way, so a delete and a create count as a move only when exactly one tombstone and exactly one create share the hash inside the window. Any other combination is treated as broken references.
  - Content hashes come from the history store when available. For large binary files the hash covers size plus the first and last 64 KB.
- **When Repair Is Not Possible:** If the content changed during the move or no match turns up, references become broken instead of silently pointing nowhere. Canvas cards keep their place and show the existing *Locate* action. A *Broken References* panel lists every broken link and `.canvas` node with suggested matches by file name, and fixes them in one click.

### Clarification 8: Undo Across the New Model
- **The Problem:** StrataCanvas snapshots a whole canvas per undo step, which does not scale to large boards, and this architecture has three kinds of undoable action that Clarification 7 already assumes compose ("one undo reverts the move and every rewrite together"): text editing inside a buffer, canvas geometry, and cross-file operations. Without a stated model each phase invents its own.
- **The Proposal:** Three scoped undo stacks, one visible surface:
  - **Per-buffer undo** for note/text editing, owned by the editor (CodeMirror's history, ProseMirror's, or Monaco's), covering the open editing session. Closing the buffer drops it; History (Clarification 6) is the long-term safety net, not undo.
  - **Per-canvas undo** for geometry and card operations, replacing whole-canvas snapshots with command objects (move card from A to B, add edge, resize) so undo stays cheap on large boards.
  - **A workspace-level operation stack** for cross-file operations — move-with-link-rewrites, restores from History, reference repairs from the Broken References panel — so one undo reverts the operation and every file it touched, through the normal write path.
  - **Operation undo checks before it writes.** Undoing a workspace operation checks the `mtime` of every file it touched. If any changed since the operation, the undo shows the diff and asks instead of applying blindly, so it cannot overwrite an agent's later work.
  - **Canvas undo resets on external change.** When a `.canvas` file changes on disk, that board's undo stack is cleared. Command objects replayed over an agent's rewrite would corrupt the board. The pre-change version is still in History.
  - **External changes never enter undo.** An agent's edit to a clean buffer reloads in place (Clarification 1) and is revertible only through History. Undo is for your actions; History is for everyone's.
  - **Surface:** One Ctrl+Z that acts on whichever scope has focus, and the operation stack exposes its entries in a small *Recent Operations* list so a multi-file operation is undoable even after focus has moved on.

---

## 4. The Phases

Implementation is a **Phase 0 scaffolding pass**, a **markdown round-trip spike** that runs alongside it, and **8 modules** built on Phase 0. Each has its own doc under `docs/phases/`; together they are the Technical Specification. The spike ran first because it depends on nothing and its result decided whether the Rich editor's round trip (Clarification 1) holds; Phase 8 later made the Markdown view, which needs no round trip, the default. Whiteboard files come in Phase 2 because the pane shell in Phase 3 opens everything as a file path plus a view mode, whiteboards included.

| Phase | Doc | One-liner |
| :--- | :--- | :--- |
| S | `docs/phases/spike-md-round-trip.md` | Standalone remark/mdast ↔ editor-schema round trip and block-range patcher; must pass both gates before Phase 4 |
| 0 | `docs/phases/phase-0-contracts-config-scaffolding.md` | New repo, build, security baseline, config, lint, Phase 1 contracts, BLOCK.md inventory, bench generator and runner |
| 1 | `docs/phases/phase-1-workspace-tree-buffers.md` | 1a: scanner, watcher, write path, tree, buffers, single-pane shell. 1b: history, conflict UX, operation stack |
| 2 | `docs/phases/phase-2-canvas-files-reference-index.md` | Whiteboard ported onto `.canvas` files, reference index, link rewriting on rename/move |
| 3 | `docs/phases/phase-3-viewport-shell-theming.md` | Split-pane/tabbed shell, view registry, command palette, theme engine on tokens |
| 4 | `docs/phases/phase-4-rich-note-editor.md` | Zero-markup WYSIWYG editor on the spike's bridge; switchable for `.md` since Phase 8 |
| 5 | `docs/phases/phase-5-web-sandbox-snapshots.md` | `workspace-web://` sandbox, hot-reload preview, PDF view, live board cards (pages, PDFs, video, YouTube) |
| 6 | `docs/phases/phase-6-graph-search-llm-context.md` | Full-text index in a worker thread, the Search tab, the Links panel, the LLM context bundler; MCP bridge deferred |
| 7 | `docs/phases/phase-7-terminal.md` | Terminal tabs (xterm.js, node-pty), built before Phase 6 |
| 8 | `docs/phases/phase-8-markdown-view.md` | Markdown view: CodeMirror live preview over the file's own text, the default for notes, built before Phase 6 |

---

## 5. Repository & Process Layout

Phase 0 creates `ARCHITECTURE.md` from this section. From then on `ARCHITECTURE.md` describes what exists and outranks this section.

### Directory layout

| Path | Holds |
| :--- | :--- |
| `src/contracts/` | Typed APIs, events, and IPC channel definitions shared by every process |
| `src/main/<block>/` | Main-process blocks, each with its `BLOCK.md` |
| `src/preload/` | The one preload bridge. It exposes the IPC channels declared in `src/contracts/` and contains no logic |
| `src/renderer/<block>/` | Renderer blocks, each with its `BLOCK.md` |
| `src/shared/<block>/` | Pure, process-agnostic blocks usable from main and renderer (no Electron or DOM imports) |
| `config/` | `tokens.json`, `behavior.json`, `budgets.json` |
| `fixtures/` | Test corpora (the markdown round-trip corpus, fixture workspaces) |
| `scripts/` | `generate-bench.ts` and other dev scripts |
| `bench/` | Generated bench workspace (gitignored) plus `bench/README.md` with the reference machine |
| `docs/` | This document, `docs/README.md`, `docs/phases/` |

### Block inventory

A block's `BLOCK.md` skeleton exists from Phase 0; its contract lands at the start of its phase. A new block means this table and the owning phase doc grow it in the same change.

| Block | Process | Phase | Job |
| :--- | :--- | :--- | :--- |
| `access` | main | 1 | Granted folders and files; every path-taking IPC handler checks it |
| `workspace-scanner` | main | 1 | One startup read of every text file; streams contents to consumers |
| `watcher` | main | 1 | Recursive workspace watch, ignore globs, self-write suppression |
| `write-path` | main | 1 | The only mutation funnel: `mtime` check → history record → atomic write/rename/delete with Windows retry → watcher suppression |
| `rich-docs` | main | — | Word (`.docx`) and RTF documents read and written as Markdown by write-path, so the rich editor edits them (added 2026-12-05) |
| `history` | main | 1b | Content-addressed versions, JSONL logs, baseline, coalescing, retention |
| `operation-stack` | main | 1b | Workspace-level undoable operations with `mtime`-checked undo |
| `buffer-store` | renderer | 1 | One `FileBuffer` per open path; dirty state; autosave; reload events |
| `file-tree` | renderer | 1 | Tree state, expansion memory, virtualized list; CRUD requests go to `write-path` |
| `code-view` | renderer | 1 | Monaco editor bound to a buffer |
| `conflict-bar` | renderer | 1b | Accept Disk / Keep Mine, fatigue collapse, whole-file normalization diffs |
| `history-view` | renderer | 1b | Version list, Monaco diff, Restore, Deleted Files |
| `app-shell` | renderer | 1 | Composition root: tree plus one pane. Phase 3 replaces its pane with `pane-layout` |
| `media-protocol` | main | 2 | `canvas-file://` streaming with HTTP Range, granted paths only |
| `canvas-document` | renderer | 2 | `.canvas` load/save and per-canvas command-object undo |
| `whiteboard-view` | renderer | 2 | The ported infinite canvas, rendering a `canvas-document` |
| `reference-index` | main | 2 | Target path → referencing locations; move/rename rewrites; tombstones |
| `broken-references` | renderer | 2 | Broken References panel: broken links and board file nodes, suggestions, one-click repair |
| `md-bridge` | shared | S | mdast ↔ editor schema, serializer handlers, block-range patcher, link extraction |
| `pane-layout` | renderer | 3 | Split/tab layout model, Zen mode, session restore |
| `view-renderers` | renderer | 3 | `(filePath, viewMode)` → renderer registry and default-view rules |
| `theme-engine` | renderer | 3 | `tokens.json` → CSS custom properties; theme overrides |
| `command-palette` | renderer | 3 | Commands and hotkeys |
| `rich-editor` | renderer | 4 | ProseMirror surface over `md-bridge`, with md-bridge in a worker |
| `markdown-view` | renderer | 8 | The Markdown view: CodeMirror over a note's buffer, live preview, text commands |
| `web-sandbox` | main | 5 | `workspace-web://` handler, token map, scope, CSP, unsaved-text overlays, frame rules |
| `web-view` | renderer | 5 | The Live Web View pane: one sandboxed frame per mount, reload on change |
| `text-index` | main | 6 | In-memory full-text index in a worker thread, fed by `workspace-scanner`, the watcher and writes |
| `context-bundler` | main | 6 | Structured LLM bundles from notes, folders, and card selections |
| `search-view` | renderer | 6 | The Search tab: results grouped by file with matching lines |
| `links-panel` | renderer | 6 | The sidebar's Links section: links in, links out, board edges |
| `mcp-bridge` | main | 6 | Optional local MCP endpoint over the reference index and canvas graph; deferred to a phase of its own |
| `terminal-host` | main | 7 | Shells for terminal tabs on node-pty: shell choice, start, input, resize, kill |
| `terminal-view` | renderer | 7 | Terminal tabs: the session registry and the xterm.js view |

### Process rules

1. **The renderer is untrusted and offline.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`; IPC answers only the app's top-level frame; the app CSP allows bundle scripts only, no `eval`, no network, plus `frame-src workspace-web: canvas-file: http: https:` from Phase 5 (Clarification 2, "No navigation out"; `canvas-file:` frames show PDFs in Chromium's viewer, Phase 5 decision 19). One exception to offline: a board's YouTube card loads its player from `youtube-nocookie.com`, and main's frame guard admits nothing else (Phase 5 decision 35). Ported from StrataCanvas.
2. **Web pages are a lower trust tier.** `.html` content runs only in `workspace-web://` frames with their own scope and CSP (Clarification 2).
3. **A card is inert until entered.** Exactly one card takes input at a time. Live cards show their content without being entered, but take no input (Phase 5 decision 29).
4. **Every file opens editable.** The app writes only files you edited, only after the `mtime` check passes, and records the previous version first (Clarifications 1, 4, and 6).
5. **Buffers live in the renderer; disk lives in main.** The renderer never touches `fs`. Reads, writes, watching, history, and indexing happen in the main process behind contracts.
6. **One `registerSchemesAsPrivileged` call** in `src/main/` registers every custom scheme.
7. **Main decides what a terminal runs.** The renderer can start a shell for a terminal tab, type into it, resize it and close it; main chooses the program, its arguments, environment and folder (Phase 7 decision 5).
