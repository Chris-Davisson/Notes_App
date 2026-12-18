# Notes App

Local-first, AI-native note-taking, OneNote-style Notebook, infinite whiteboard, Kanban board, and interactive workspace built with Electron, React, and TypeScript. Every note, `.page`, `.canvas`, `.kanban`, and HTML tool lives as a plain file in a regular folder on disk.

![Notes App demo showing Markdown live preview, linked Kanban tasks, Notebook Pages with live inline HTML, infinite Canvas boards, sandboxed local HTML tools, Notebook Binder mode, and AI Context Bundles](docs/assets/demo.gif)

[Download the rolling alpha](https://github.com/Chris-Davisson/Notes_App/releases/tag/v0.0.1) for Apple Silicon or Windows x64. Successful pushes to `main` refresh the same three downloads. Use **Settings → General → Check for updates** to compare the installed build with GitHub. When a different build is available, choose the Windows installer, portable Windows ZIP or Apple Silicon Mac ZIP directly in Settings. Your browser downloads the file for manual installation. **View downloads** opens the full release page. See the [release process](docs/RELEASE.md#rolling-alpha).

## Where to Start (Humans & AI Agents)

1. **[`ARCHITECTURE.md`](ARCHITECTURE.md)** — **Start here.** Authoritative description of how the system works today: shell modes, view routing, security rules, directory layout, build/packaging, and runtime conventions.
2. **[`src/contracts/`](src/contracts/)** — Typed APIs, events, and IPC channels (`src/contracts/ipc.ts` is the allowlist).
3. **[`config/`](config/)** — All design tokens (`tokens.json`), behavioral tunables (`behavior.json`), and performance budgets (`budgets.json`).
4. **`src/<process>/<block>/BLOCK.md`** — Short per-block behavior notes, dependencies, and test coverage. Read only the blocks you touch.
5. **[`docs/VISION.md`](docs/VISION.md)**, **[`docs/README.md`](docs/README.md)** & **[`docs/RELEASE.md`](docs/RELEASE.md)** — Prescriptive design principles, non-goals, architectural invariants, config/budget reference tables, doc rules, and testing/release checklists.

## What It Does Today

- Use **New** or `Mod+Alt+N` to start a Markdown note in Workspace or a Page in Notebook. The arrow beside **New** offers both formats, Canvas and Kanban. **Search** (`Mod+Shift+F`) finds saved text, including offscreen Page columns and Canvas cards.
- Press `Mod+Shift+P` and choose **Append to Markdown Note**. Filter by name or folder, check the selected path, and enter text to add on a new line. **Append** saves immediately, even in Manual Save mode. Save or resolve any pending edits in the target note first.
- Click the workspace name to open another folder. Drag the sidebar edge to resize it. Snap the window to either side or shrink it to the operating system’s minimum. Below 600 pixels wide, use **Show sidebar** to open the file tree over the editor. Widening the window restores the previous sidebar layout. Links and Recent Operations scroll separately, and External changes stays at the bottom.
- In Markdown, select a passage to count its words. Zen mode hides the navigation, formatting bar and writing footer. Use the **Tt** button to show formatting while writing in Zen. In narrower panes, **…** opens more actions.
- Select text in a Page or Markdown note and choose **Make task** (`Mod+Alt+K`). Pick a Kanban board and list, or create a board. Use the card’s **Source** link to go back. The task lives on the board and the original note stays intact.
- Choose **Context** to preview text before copying. Remove linked files or redact a selection, then copy when ready. After creating a task, its preview includes just the task and captured excerpt.
- **External changes** groups recent file activity. Compare a file in History and mark it reviewed without changing the file or resolving a conflict.
- On folder switch, reload or quit, the app checks that pending edits were saved or copied to the original workspace’s History. **Review draft** opens the latest unsaved version beside the current file. Failed saves offer **Retry** and **Save a copy**.
- If Code fails to load, choose **Open Page** to return to the Page or **Reload app** to retry after a save check. If the editor stops responding during quit, the wait dialog closes when it replies. **Quit Anyway** requires a second confirmation and can lose unsaved edits.
- **Two shell modes:** **Workspace mode** (virtualized live file tree, split panes, tabs, terminal tabs, Recent Operations, Links panel) and **Notebook / Binder mode** (OneNote-style 2-column Sections → Pages binder over plain folders, single focused pane, persistent Settings gear). Workspace is the default; Settings → Display → *Sidebar modes* offers Notebook only, or both with a switch.
- **Choose what shows:** Settings → Display → Interface turns off the word count, token count, line and column, Context and Make task buttons, terminal button, Recent Operations, Links panel and External changes counter.
- **Notes, plain text & Office docs:**
  - `.md` / `.markdown` / `.mdx` open in **Markdown** (CodeMirror live preview over the file's raw text with formatting toolbar and `[[` link completion) and switch to **Article** or raw **Text** (Monaco). If the editor fails to open or render, Text switches to CodeMirror with the same unsaved changes.
  - `.txt` renders strictly as plain text in Monaco — no Markdown or Rich modes offered.
  - Existing Word and RTF documents open in a read-only Rich preview. Choose **Edit a copy** or **Back up & edit original**. The latter creates and verifies a byte-for-byte sibling before allowing edits. Conversion can lose pictures, comments, formatting and tracked changes. History stores converted text.
- **OneNote-style `.page` & infinite `.canvas` boards:** Both store standard JSON Canvas 1.0 (`nodes` + `edges`). `.page` opens as a 100%-scale paper sheet with click-anywhere plain-text → Markdown columns, interactive checkboxes, VS Code-style keyboard editing, local undo/redo, hover drag bars, and live media/YouTube/PDF/HTML embeds; `.canvas` opens as an infinite zoomable whiteboard with connectors, shapes, auto-layout, minimap, and presentation mode. Both switch between `Page`, `Board`, and `Code` views, and render self-contained inline HTML/CSS/JS text nodes live in sandboxed frames.
- **Wiki articles:** **New → Wiki article** opens a Markdown template for editing. Notes with `layout: article` reopen in **Article** view. Choose **Edit** to return to Markdown. The title comes from `title`, a leading `# Heading`, or the filename, in that order. Two or more section headings through level three produce a contents list. Page and Canvas cards offer a compact article without backlinks. Kanban notes keep their board view.
- **Properties form:** use **Properties: Add Property** in the command palette to start a YAML header. Edit text, numbers, checkboxes, dates and lists in the form. Use **Edit as text** for nested properties, multiline values and lists with comments on individual items.
- **Move images by dragging:** in Markdown, drag a picture to a new spot; a line shows where it will land, and Escape cancels.
- **Markdown undo and redo:** Switch away and back to undo a deleted property or other edit. The app remembers up to 20 recently edited Markdown files while the workspace is open. If the text changed while you were away, the old undo history is discarded.
- **Tidy tables:** turn on *Tidy Markdown tables* in Settings → General to align a table when you leave it. To format the whole note once, run **Table: Line Up All Tables in Note** from the command palette. Undo reverses the formatting in one step.
- **Pins and file order:** right-click → **Pin to Top** keeps files and folders above the tree. Settings → Display → **Sort files** orders by name, date modified, date created, or **Manual**. Drag the dotted grip on the left to reorder within the same folder. Drag the name to move a file into another folder. The bottom-left padlock appears only in Manual mode and disables dragging rows and pins. Other sort modes ignore the saved lock.
- **Default views and playback.** In **Settings → General**, choose a file type and its opening view. For example, choose `.md` and **Article**. Select **Automatic** to follow note properties again. Audio and video have separate **Play on open** switches, both off by default. Restored tabs stay quiet.
- **Reading places:** the reader remembers your PDF page or EPUB chapter and scroll position. Add or jump to bookmarks in the toolbar. Places and bookmarks stay in local workspace settings and follow moves and renames made in the app. PDF tracking depends on the built-in viewer reporting its page.
- **Kanban boards:** `.kanban` files (and `.md` files carrying Obsidian `kanban-plugin:` YAML frontmatter) open as drag-and-drop Kanban boards with Board/List layouts, `#tag` filters, due dates, WIP limits, and archives, switching cleanly to `Markdown` or `Code`/`Text`.
- **Live Web & Data/Media studios:** Switch `.html` and `.htm` between **Web** and **Code** to edit the source and preview unsaved changes. Code switches to a backup editor if the primary editor fails to load or render. Sandboxed offline `workspace-web://` preview with hot-reload for `.html`/`.css`/`.js`, plus built-in viewers/editors for PDF, images/SVG, video/audio, CSV/TSV/JSONL spreadsheets, JSON/GeoJSON, Jupyter `.ipynb`, Mermaid/Excalidraw diagrams, 3D meshes, archives/Office/EPUB, read-only SQLite, fonts, and WASM/hex.
- **Safe co-editing with AI agents:** Mtime-checked atomic writes (`Auto-Save` or `Manual Save`), content-addressed local file history with Monaco diff & Restore, conflict-bar fatigue collapse, undoable cross-file moves with link rewriting, worker-thread full-text search, and editable context previews.

## Sync a workspace

Sync is manual. Set it up in **Settings → Sync**. After the first copy, use the sync button beside the workspace name or the controls in Settings to transfer saved changes. Opening or editing a note never starts a sync. Resolve outstanding drafts first.

- **Different networks, such as work and home** — Choose **Create cloud copy** and pick a location managed by iCloud Drive, Dropbox, OneDrive or Google Drive. Keep the copy downloaded on both computers, including its hidden `.notes-sync.json` marker. Before leaving work, sync and wait for your provider to upload the copy. At home, let your provider finish downloading, then sync. Repeat in reverse when leaving home. Your provider controls replication and any conflicts between its own replicas.
- **Same private IPv4 subnet** — Choose **Make this the main computer**, then **Copy pairing code**. Keep the main workspace open and **Listening**. It waits for requests without starting transfers. Only share the code with trusted computers as it grants read, write and deletion access. **Pause listening** stops network sync and remembers the pairing, even across restarts. To switch networks, pause, choose the current address and press **Start listening**.

On a second computer choose **Clone from cloud folder** or **Clone from network** on the welcome screen or in **Settings → Sync**. Select the cloud copy or enter the pairing code. Pick a local parent folder. Choosing Documents for a workspace named Work Notes creates and opens `Documents/Work Notes`. Other files in Documents stay separate. Cloning refuses an existing destination. **Advanced → Link this existing workspace** deliberately merges both folders after confirmation.

On a network clone, choose **Pull from main** to receive changes, **Push to main** to send yours, or **Sync both ways** to do both. Each action looks for the paired main computer on the local network and falls back to its last known address. Nearby can stay off. For cloud folders, **Sync now** exchanges changes both ways.

Saved files, folders and deletions follow the chosen direction. Hidden paths, symbolic links, ignored build and dependency folders, drafts, app settings and History stay local. A file over 128 MiB pauses sync. Keep backups, especially for binary files that History cannot restore.

Pull and Push leave conflicting files untouched and list them in **Settings → Sync**. Changes in the other direction stay pending. When syncing both ways, if both sides edited a file, the shared version keeps its name and the local version gets a sibling with “conflict” in the name. An edit wins over a concurrent deletion. Open **Settings → Sync** for status and **External changes** to review incoming edits. **Disconnect** keeps all copies. Disconnecting the main computer revokes its pairing code for everyone.

## Send a file or text with Nearby

Open **Nearby** in the sidebar or under *Other ways to start* on the welcome screen on both computers and enable it once. The Calm interface hides the sidebar row until you show it in Settings → Display → Interface. While Notes App is open it shares the computer name and a temporary device identifier on private local networks. Opening Nearby or choosing **Refresh** looks for other enabled copies of Notes App. Discovery requires local multicast and never shares workspace contents.

Choose a computer, check its displayed ID against the receiving screen, then send the currently open saved file or selected, pasted or typed text. The recipient can decline, save the file under a new name or copy accepted text to the clipboard. This one-time transfer leaves the workspaces independent. Turn off Nearby to stop discovery and receiving.

## Using Codex or Claude Code in a notes folder

Open **Settings → General → AI agents** in the workspace you want to share.

1. **Create AGENTS.md** installs a short guide at the workspace root. It explains Notebook sections, Markdown, Pages, Canvas and Kanban, and includes a working Page example. Existing files are preserved. Use **Copy guide** to merge instructions yourself. If you use `CLAUDE.md`, include `@AGENTS.md` there or paste the guide. Start a new agent session in this folder.
2. **Enable local MCP** if you want the agent to see the active document path or use Notes App search. Use **Copy Codex config** for the [Codex TOML configuration](https://developers.openai.com/codex/mcp/) or **Copy Claude Code config** for [Claude Code MCP JSON](https://code.claude.com/docs/en/mcp). Merge the server entry into your existing client configuration. Keep machine-specific paths local. The client needs `node` on PATH. Restart the client after adding the server.
3. Choose **Agent access**. Start with **Read only** to search, inspect links and preview drafts. **Read + create Pages** also permits new Notebook Pages. **Read, create and edit** allows immediate saves to Markdown, Pages and canvases, new wiki indexes, wiki articles and linked Kanban tasks.

The guide works with the app closed. MCP sharing starts off and ends on folder switch, window close, reload or quit. Re-enable it when you return. The same client configuration works for the same folder and app location. Other local processes under your account can use enabled access. MCP settings do not limit separate filesystem or terminal permissions.

### Things to try

- “Use notes_app to write a wiki article on the Severn bore from my field notes. Fill the info box, link related notes under See also, and show me the preview before saving.”
- “Use notes_app to find the launch notes. Show me a proposed wiki index grouped by topic, cite the source files, and flag broken links. Wait for me to review it before saving.”
- “Read the Decisions section of our meeting note. Update just the release date and add a linked review task to the To Do list on Tasks.kanban.”
- “Inspect Roadmap.canvas. Place a file card for the launch plan beside Milestones and connect them. Keep the existing layout.”

### How discovery works

The client initially sees only `notes_discover`, `notes_read` and `notes_write`. Call `notes_discover({})` for the catalog, `notes_discover({"topic":"wiki"})` for the workflow or `notes_discover({"action":"preview_wiki"})` for one schema, required permission and current availability. A client can go straight to a known action. Restart clients that cached the earlier five tools and update scripts to use the new wrappers.

For example, after finding `Plan.md`, preview and save an index with the same input.

```text
notes_read({"action":"outline","input":{"path":"Plan.md"}})
notes_read({"action":"preview_wiki","input":{"path":"Index.md","title":"Project","items":[{"path":"Plan.md","section":"Launch"}]}})
notes_write({"action":"create_wiki","input":{"path":"Index.md","title":"Project","items":[{"path":"Plan.md","section":"Launch"}]}})
notes_read({"action":"preview_article","input":{"path":"Severn bore.md","title":"Severn bore","summary":"A tidal bore on the River Severn","facts":[{"label":"Location","value":"Gloucestershire"}],"lead":"The **Severn bore** is a tidal bore on the River Severn.","sections":[{"heading":"Formation","body":"…"}],"seeAlso":[{"path":"Tides.md"}]}})
notes_read({"action":"links","input":{"path":"Index.md"}})
```

Use `draft_note` to assemble sections and source links. Review its result and pass the returned `path` and `text` to `create_note`. The app checks that the listed source files exist. The agent still needs to read them and check the claims. For an existing note or index, `edit_note` appends or replaces one unique literal passage.

MCP reads saved Markdown, Pages, canvases and Kanban boards, skipping hidden paths. Use `outline` for heading ranges, card positions and edge IDs. For a section, pass its `offset`, `endOffset` and the outline’s `revision` to `read_document`. Continue long reads with `nextOffset` as the new offset and the same revision. Files over the edit limit return a read-only preview. Edits require current revisions and clean editors. New files require an existing parent folder and cannot overwrite a file. Review saved versions in History and undo a linked task in Recent Operations.

## Requirements

Node 22.22.2 or later. Windows PowerShell 5.1 has no `&&`; run commands one at a time or use PowerShell 7.

## Commands

| Command | Does |
| :--- | :--- |
| `npm install` | Install dependencies |
| `npm run dev` | Vite dev server plus Electron with hot reload |
| `npm run build` | Compile tokens (`tokens.css`), main/preload bundles (`dist-electron/`), and renderer (`dist/`) |
| `npm start` | Production build, then launch Electron |
| `npm run smoke` | Build, launch with `--smoke-test`, verify page, preload bridge, and `@parcel/watcher`; exits 0 on pass |
| `npm run typecheck` | Type-check renderer and Node/Electron tsconfigs |
| `npm run lint` | ESLint (including tunable-literal rules in `eslint-rules/`) + Stylelint |
| `npm run test:desktop` | Build and exercise the desktop app in a temporary profile with disposable workspaces, including save failures, restart and recovery |
| `npm run test:layout` | Check alignment, typography, keyboard access and narrow panes in an isolated Electron workspace. Set `NOTES_TEST_SCREENSHOTS` to save previews. |
| `npm test` | Run full Vitest suite (includes `docs:check` and markdown corpus gates) |
| `npm run docs:check` | Mechanically verify config keys, budget rows, blocks, and doc paths |
| `npm run test:rust` | Optional [Rust pilot](FUTURE_FEATURES.md#tried-and-dropped-rust) with Cargo. Test and build the release binary, verify term counts and benchmark one-shot and persistent modes |
| `npm run bench:rust` | Repeat the check against the already compiled local binary |
| `npm run bench:generate` | Generate deterministic `bench/workspace/` |
| `npm run bench` | Build and run performance budget probes on a fresh temporary workspace and profile |
| `npm run package:win` | Build a Windows x64 installer and ZIP in `release/windows-x64/` from macOS or Windows |
| `npm run package:mac` | Build unpacked macOS arm64 app in `release/mac-arm64/` |
| `npm run test:packaged:mac` | Build `release/mac-arm64/` via `npm run package:mac`, then verify the Mac package signature, file watcher, first-line save and draft recovery in a disposable profile. With the default terminal setting it also checks the terminal helper. Run `node scripts/desktop/packaged-mac.mjs "/path/to/Notes App.app"` directly to check an existing local build without rebuilding. |
| `npm run demo:gif` | Build and record the repository demo GIF (`docs/assets/demo.gif`) in a disposable workspace and Electron profile |
