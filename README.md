# Notes App

Notes App opens a folder of notes and files on macOS or Windows. Use Notebook to browse sections and pages, or Workspace to work in tabs and split panes. Markdown notes, Pages, Canvas boards, Kanban boards and HTML tools are ordinary files in that folder.

![Notes App demo showing Markdown live preview, linked Kanban tasks, Notebook Pages with live inline HTML, infinite Canvas boards, sandboxed local HTML tools, Notebook Binder mode, and AI Context Bundles](docs/assets/demo.gif)

[Download the rolling alpha](https://github.com/Chris-Davisson/Notes_App/releases/tag/v0.0.2) for Apple Silicon or Windows x64. Successful pushes to `main` refresh the same three downloads. Use **Settings → General → Check for updates** to compare the installed build with GitHub. When a different build is available, choose the Windows installer, portable Windows ZIP or Apple Silicon Mac ZIP directly in Settings. Your browser downloads the file for manual installation. **View downloads** opens the full release page. See the [release process](docs/RELEASE.md#rolling-alpha).

## First launch

Choose **Open Folder…** to open a local folder. **Other ways to start** contains cloning and Nearby. A new profile starts in **Notebook** with the **Calm** preset. The sidebar switch changes between Notebook and Workspace.

- **Notebook** shows top-level folders as sections and files as pages. One pane is visible. **Done** returns from tools such as Settings or History.
- **Workspace** shows the file tree, tabs and splits. Switching to Notebook preserves that layout.
- **Settings → Display → Interface** controls which sidebar modes are available.
- **Settings → Features** controls what appears in menus, the command palette and toolbars. **Calm** starts with writing, Pages, Canvas and Reader. **Standard** adds Wiki, Docs, Kanban, linked tasks, properties and Recent Operations. **Power** shows all optional controls, including developer, AI and sharing tools. Expand a group to change it or individual controls. A mix appears as **Custom** until it matches a preset.

**New → More…** shows all creation choices once. Hiding a feature keeps its keyboard shortcuts and existing files working. Opening a board, a note with `layout: docs` or `layout: article`, or a file with a saved view still uses that view. Changing presets leaves saved views, running services, permissions and recovery protections intact.

Existing profiles without a preset use Power or retain a customized mix. The last selected mode applies when both modes are available. Some controls only appear in Workspace.

## Scratch

Press **Command+Shift+J** on macOS or **Ctrl+Shift+J** on Windows, click the note icon beside Settings, or choose **Toggle Scratch** from the command palette. Drag the panel edge or focus it and use the arrow keys to resize. **Source** shows the editable Markdown. **Margin** gives you a separate place for loose text. On a narrow panel, toggle Margin to return to the main text.

- Paste as plain text. Copy a selection to offer Markdown and formatted HTML to the receiving app. Source copies the exact selected Markdown. **Copy Markdown** copies the entire working text as plain text, excluding the margin.
- Paste first into a blank scratch to enable **Compare**. You can copy the first paste or restore it and undo the restoration. Typing first leaves Compare off for that draft.
- **New** starts fresh. **Recent** reopens previous drafts. Scratch saves locally per workspace even in Manual Save mode. Drafts expire silently after 14 days without edits, a restore or a successful copy. Viewing a draft does not renew it. A visible draft stays until you leave it.
- Only **Keep** creates a file. It saves the main Markdown in **Quick Notes** at the workspace root, adding a number if the name exists. The file survives Scratch expiration.

## Notes and navigation

`Mod` means Command on macOS and Ctrl on Windows. `Mod+Shift+P` opens the command palette. Hiding a button leaves the corresponding command available.

- Use **New** or `Mod+Alt+N` to start a Markdown note in Workspace or a Page in Notebook. The arrow beside **New** offers both formats, Canvas and Kanban. **Search** (`Mod+Shift+F`) finds saved text, including offscreen Page columns and Canvas cards.
- Press `Mod+Shift+P` and choose **Append to Markdown Note**. Filter by name or folder, check the selected path, and enter text to add on a new line. **Append** saves immediately, even in Manual Save mode. Save or resolve any pending edits in the target note first.
- Click the workspace name to open another folder. Drag the sidebar edge to resize it. Snap the window to either side or shrink it to the operating system’s minimum. Below 600 pixels wide, use **Show sidebar** to open the file tree over the editor. Widening the window restores the previous sidebar layout. Links and Recent Operations scroll separately, and External changes stays at the bottom.
- In Markdown, select a passage to count its words. Zen mode hides the navigation, formatting bar and writing footer. Use the **Tt** button to show formatting while writing in Zen. In narrower panes, **…** opens more actions.
- Select text in a Page or Markdown note and choose **Make task** (`Mod+Alt+K`). Pick a Kanban board and list, or create a board. Use the card’s **Source** link to go back. The task lives on the board and the original note stays intact.
- Use **Copy Context Bundle** in the command palette or the **Context** button to preview text before copying. Remove linked files or redact a selection, then copy when ready. After creating a task, its preview includes just the task and captured excerpt.
- **External changes** groups recent file activity. Compare a file in History and mark it reviewed without changing the file or resolving a conflict.
- **History** records distinct saves, recovery drafts and external changes. When the workspace reaches its default 1 GiB disk budget, the oldest eligible versions go first. The latest disk version and an unreplaced draft of a live file stay protected. **Settings → General → History limits (advanced)** changes this and the memory limits for undo, Recent Operations, deleted-file snapshots and External changes.

## Saving and recovery

**Auto-Save** waits for a pause in typing. Continuous typing can leave edits in memory beyond the delay. With **Manual Save**, use `Mod+S` for the current file or `Mod+Alt+S` for all files.

During a normal folder switch, reload, close or quit, the app checks that edits have been saved or copied to the original workspace’s History. **Review draft** compares a recorded draft with the current file. Failed saves offer **Retry** and **Save a copy**. If the editor does not answer, **Quit Anyway** requires a second confirmation.

A renderer crash can lose edits since the last successful save. After an automatic reload, check the file and **History**. A second crash within 30 seconds offers **Reload** or **Quit**.

If live updates or search cannot restart, use **Retry** in the workspace notice or Search. If the app reports damaged settings or workspace records, the notice identifies the affected folder and any backup it created.

## File views

- **Notes, plain text & Office docs:**
  - `.md` / `.markdown` / `.mdx` open in **Markdown** (CodeMirror live preview over the file's raw text with formatting toolbar and `[[` link completion) and switch to raw **Text** (Monaco) or a formatted look: **Reader**, **Wiki**, **Docs** or **Print**. If the editor fails to open or render, Text switches to CodeMirror with the same unsaved changes.
  - `.txt` renders strictly as plain text in Monaco — no Markdown or Rich modes offered.
  - Existing Word and RTF documents open in a read-only Rich preview. Choose **Edit a copy** or **Back up & edit original**. The latter creates and verifies a byte-for-byte sibling before allowing edits. Conversion can lose pictures, comments, formatting and tracked changes. History stores converted text.
- **Pages and Canvas boards:** Both store standard JSON Canvas 1.0 (`nodes` + `edges`). `.page` opens as a 100%-scale paper sheet with click-anywhere plain-text → Markdown columns, interactive checkboxes, VS Code-style keyboard editing, local undo/redo, hover drag bars, and live media/YouTube/PDF/HTML embeds; `.canvas` opens as an infinite zoomable whiteboard with connectors, shapes, auto-layout, minimap, and presentation mode. Both switch between `Page`, `Board`, and `Code` views, and render self-contained inline HTML/CSS/JS text nodes live in sandboxed frames.
- **More pane actions (•••)** holds Print and Markdown’s Text view, plus History and split controls in Workspace. The header keeps the current view visible when there’s room. In narrow panes and Zen mode, open **•••** for all available views.
- **More pane actions → Default view for this file** saves the selected view for this Markdown file only. Choose Markdown, Text, Reader, Wiki, Docs or Print, then tick the checkbox. Temporarily switching views leaves that choice intact. Uncheck it in the saved view to return to the usual opening rules. The choice stays local to this workspace.
- **Reader, Wiki, Docs and Print** show the same file in different layouts, and your place carries over when you switch. They also open HTML files, without scripts or page styling. Choose **Code** to edit HTML.
- **Reader** is for long-form reading. Choose **Reader** in the pane header or under **More pane actions**. Use **Aa** to choose from eight paper colors or follow the app theme. Adjust typeface, size, line spacing, letter spacing, word spacing, column width and time remaining. Hover over a wikilink to preview it, click to pin it or use Cmd/Ctrl+click to open it. In narrow panes, click a link or side note number to read it inline.
- **Reader, Wiki, Docs and Print are read-only.** Switch to **Markdown** or **Text** to edit a note. To write and read side by side, split the pane and choose a view in each pane.
- **Side notes** are saved in the file as numbered Markdown footnotes, so other apps can read them. In Markdown, put the cursor after a sentence, choose **Side note** in the formatting bar, type the note and press Enter. You can also write `A sentence.[^1]` and put `[^1]: The note.` on a separate line after a blank line. Reader places the note in the margin. Wiki, Docs and Print list side notes at the end.
- **Reader images** appear in the right margin on wide pages. Use **Aa → Images → Inline** to keep them in the text. Narrow panes and image-only notes use inline images automatically. Set a local `image` or `cover` property for a title picture, or put `![[photo.png]]` or `![Caption](photo.png)` on its own line. Place images together in a paragraph to group them. The image title, descriptive alt text or wiki alias supplies the caption. In any formatted view, click an image to enlarge it. Choose **Zoom in** and drag to pan. Press Escape to return.
- **Highlights** let you select text in Reader, optionally add a margin note and choose **Highlight**. Click the note to edit or remove it. Your position and highlights stay in local workspace settings and follow file moves made in the app. The Markdown file stays unchanged. If an edit makes the passage impossible to locate, look under **Highlights from earlier text** at the end of the note.
- **Docs → Aa** adjusts page width, outline visibility, paper, typography and code size. **Wide** is the default. **Reading** limits the width, and **Full width** lets examples and tables fill the available space. Turn off **Show outline on wide screens** to give the page more room. Use **Wrap long lines** to set the default for code examples. Your Docs choices are saved separately from Reader in each workspace.
- **Docs** has a searchable outline, linked note previews and code examples with Copy and Wrap controls. Click the # beside a heading to copy its local fragment for a link like `[Setup](#setup)`. Use fenced code blocks with a language name for syntax highlighting. Add `layout: docs` to Markdown frontmatter to open in Docs unless a saved default takes priority. Try the [software note starter](docs/software-note.md) or read the [Docs formatting guide](docs/note-templates.md#writing-software-documentation).
- In **Wiki**, click **Contents** to expand or collapse the outline on the left. Selecting a heading keeps the outline open. In narrow panes, the outline expands above the article.
- **Wiki articles:** **New → Wiki article** opens a Markdown template for editing. Notes with `layout: article` reopen in **Wiki** unless a saved view takes priority. Switch to **Markdown** to write. Wiki AI tasks open Markdown before changing the note. The title comes from `title`, a leading `# Heading`, or the filename, in that order. Two or more section headings through level three produce a contents list. Page and Canvas cards offer a compact article without backlinks. Kanban notes keep their board view.
- **Properties form:** use **Properties: Add Property** in the command palette to start a YAML header. Edit text, numbers, checkboxes, dates and lists in the form. Use **Edit as text** for nested properties, multiline values and lists with comments on individual items.
- **Move images by dragging:** in Markdown, drag a picture to a new spot; a line shows where it will land, and Escape cancels.
- **Undo and Redo** work after saving and switching tabs. Press `Mod+Z` or use the pane’s Undo button. Open editors and inactive histories share a workspace memory budget. The oldest inactive histories go first. Under pressure, Text and Rich views can lose an entire undo stack. Switching back requires unchanged content. Markdown and Text views have separate histories, shared across panes of the same kind. After a rename, move or deletion, Undo in the tree applies to that file operation.
- **Tidy tables:** turn on *Tidy Markdown tables* in Settings → General to align a table when you leave it. To format the whole note once, run **Table: Line Up All Tables in Note** from the command palette. Undo reverses the formatting in one step.
- **Pins and file order:** right-click → **Pin to Top** keeps files and folders above the tree. Settings → Display → **Sort files** orders by name, date modified, date created, or **Manual**. Drag the dotted grip on the left to reorder within the same folder. Drag the name to move a file into another folder. The bottom-left padlock appears only in Manual mode and prevents moves and reordering in the tree. Files and pinned files can still be dragged onto a canvas or page. Other sort modes ignore the saved lock.
- **Default views and playback.** In **Settings → General**, choose a file type and its opening view. For example, choose `.md` and **Wiki**. Select **Automatic** to follow note properties again. Audio and video have separate **Play on open** switches, both off by default. Restored tabs stay quiet.
- **Reading places:** the reader remembers your PDF page or EPUB chapter and scroll position. Add or jump to bookmarks in the toolbar. Places and bookmarks stay in local workspace settings and follow moves and renames made in the app. PDF tracking depends on the built-in viewer reporting its page.
- **Kanban boards:** `.kanban` files (and `.md` files carrying Obsidian `kanban-plugin:` YAML frontmatter) open as drag-and-drop Kanban boards with Board/List layouts, `#tag` filters, due dates, WIP limits, and archives, switching cleanly to `Markdown` or `Code`/`Text`.
- **Live Web & Data/Media studios:** Switch `.html` and `.htm` between **Web** and **Code** to edit the source and preview unsaved changes. Code switches to a backup editor if the primary editor fails to load or render. Web previews reload when their HTML, CSS or JavaScript changes. File views also include PDF, images/SVG, video/audio, CSV/TSV/JSONL spreadsheets, JSON/GeoJSON, Jupyter `.ipynb`, Mermaid/Excalidraw diagrams, 3D meshes, archives/Office/EPUB, read-only SQLite, fonts, and WASM/hex.
- **Inspection limits:** PDF page sizing, archive previews, and SQLite inspection and queries enforce a 512 MiB input limit. SQLite opens read-only. The PDF viewer streams the document separately from page sizing.

## Web pages and AI tasks

A local HTML page loads assets from its own folder. A page at the workspace root can load only its entry file through the page protocol. The permissions panel grants individual pages access to files or specific API origins. Inline HTML on a Page or Canvas has no file or network access.

**Settings → AI** configures an Ollama or OpenAI-compatible endpoint, a default model and reusable tasks. The right-click menus offer tasks with a default or per-task model. Selection replacements require selected text. Running a task sends its input to the configured endpoint.

### Portable AI tasks

In **Settings → AI → Reusable AI Tasks**, choose **Export Markdown** beside a saved task. Enter a workspace path such as `Research/Summarize.md` in an existing folder. Export creates a new file and leaves existing files alone. Share the file or edit it like any note.

Use **Import Markdown** to open a file as a draft. Review the prompt, output action and optional model override, then choose **Save task** to add a separate copy to app settings. Later edits to the file require another import. Importing never runs a task. Connection settings and keys stay local. The prompt itself is visible in the file.

```markdown
---
type: task
name: Summarize evidence
kind: insert-markdown
---

Summarize the evidence in {{title}}. List any unsupported claims.

{{text}}
```

Supported kinds are `insert-markdown`, `replace-selection`, `svg-icon`, `svg-cycle` and `frontmatter`. For `frontmatter`, add a property such as `field: summary`. Any kind can specify `model`. Files are limited to 64 KB and prompts to 8,000 characters.

## Sync a workspace

Sync is manual. Set it up in **Settings → Sync**. After the first copy, use the sync button beside the workspace name or the controls in Settings to transfer saved changes. Opening or editing a note never starts a sync. Resolve outstanding drafts first.

- **Different networks, such as work and home** — Choose **Create cloud copy** and pick a location managed by iCloud Drive, Dropbox, OneDrive or Google Drive. Keep the copy downloaded on both computers, including its hidden `.notes-sync.json` marker. Before leaving work, sync and wait for your provider to upload the copy. At home, let your provider finish downloading, then sync. Repeat in reverse when leaving home. Your provider controls replication and any conflicts between its own replicas.
- **Same private IPv4 subnet** — Choose **Make this the main computer**, then **Copy pairing code**. Keep the main workspace open and **Listening**. It waits for requests without starting transfers. Only share the code with trusted computers as it grants read, write and deletion access. **Pause listening** stops network sync and remembers the pairing, even across restarts. To switch networks, pause, choose the current address and press **Start listening**.

On a second computer choose **Clone from cloud folder** or **Clone from network** under **Other ways to start** on the welcome screen or in **Settings → Sync**. Select the cloud copy or enter the pairing code. Pick a local parent folder. Choosing Documents for a workspace named Work Notes creates and opens `Documents/Work Notes`. Other files in Documents stay separate. Cloning refuses an existing destination. **Advanced → Link this existing workspace** deliberately merges both folders after confirmation.

On a network clone, choose **Pull from main** to receive changes, **Push to main** to send yours, or **Sync both ways** to do both. Each action looks for the paired main computer on the local network and falls back to its last known address. Nearby can stay off. For cloud folders, **Sync now** exchanges changes both ways.

Saved files, folders and deletions follow the chosen direction. Hidden paths, symbolic links, ignored build and dependency folders, drafts, app settings and History stay local. A file over 128 MiB pauses sync. Keep backups, especially for binary files that History cannot restore.

Pull and Push leave conflicting files untouched and list them in **Settings → Sync**. Changes in the other direction stay pending. When syncing both ways, if both sides edited a file, the shared version keeps its name and the local version gets a sibling with “conflict” in the name. An edit wins over a concurrent deletion. Open **Settings → Sync** for status and **External changes** to review incoming edits. **Disconnect** keeps all copies. Disconnecting the main computer revokes its pairing code for everyone.

## Send a file or text with Nearby

Open **Nearby** in the sidebar or under *Other ways to start* on the welcome screen on both computers and enable it once. Calm hides the sidebar row while Nearby is off. Enable the row in Settings → Features → Sharing or turn on Nearby from the welcome screen. While enabled, Nearby shares the computer name and a temporary device identifier on private local networks. Opening Nearby or choosing **Refresh** looks for other enabled copies of Notes App. Discovery requires local multicast and never shares workspace contents.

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

The client initially sees only `notes_discover`, `notes_read` and `notes_write`. Call `notes_discover({})` for the catalog, `notes_discover({"topic":"wiki"})` for the workflow or `notes_discover({"action":"preview_wiki"})` for one schema, required permission and current availability. A client can go straight to a known action.

Use `build_context_bundle` with read access to collect saved notes, Pages, canvases and Kanban boards. The result includes Markdown text, file roles, omissions and an estimated token count. Unsaved changes stay private. Exclusions omit files from reads and generated lists, but literal mentions in other documents remain. Use exact listed paths and card IDs from `outline`. Narrow oversized requests by selecting fewer files or turning off neighbours.

```text
notes_read({"action":"build_context_bundle","input":{"scope":{"kind":"files","paths":["Plan.md"]},"includeNeighbours":false}})
notes_read({"action":"build_context_bundle","input":{"scope":{"kind":"folder","path":"Research"},"exclude":["Research/Archive.md"]}})
notes_read({"action":"build_context_bundle","input":{"scope":{"kind":"board","path":"Roadmap.canvas","nodeIds":["milestone"]}}})
```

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

## Development

The [documentation index](docs/README.md) links to the [architecture](ARCHITECTURE.md), [configuration and block inventory](docs/VISION.md), [benchmarks](bench/README.md) and [release checks](docs/RELEASE.md).

### Requirements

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
| `npm run test:desktop` | Build and exercise the desktop app in a temporary profile with disposable workspaces, including save failures, draft recovery and repeated renderer crashes |
| `npm run test:layout` | Check alignment, typography, keyboard access and narrow panes in an isolated Electron workspace. Set `NOTES_TEST_SCREENSHOTS` to save previews. |
| `npm test` | Run full Vitest suite (includes `docs:check` and markdown corpus gates) |
| `npm run docs:check` | Mechanically verify config keys, budget rows, blocks, and doc paths |
| `npm run test:rust` | Optional [Rust pilot](FUTURE_FEATURES.md#rust-rewrite-of-indexing--text-processing) with Cargo. Test and build the release binary, verify term counts and benchmark one-shot and persistent modes |
| `npm run bench:rust` | Repeat the check against the already compiled local binary |
| `npm run bench:generate` | Generate deterministic `bench/workspace/` |
| `npm run bench` | Build and run performance budget probes on a fresh temporary workspace and profile |
| `npm run package:win` | Build a Windows x64 installer and ZIP in `release/windows-x64/` from macOS or Windows |
| `npm run package:mac` | Build unpacked macOS arm64 app in `release/mac-arm64/` |
| `npm run test:packaged:mac` | Build `release/mac-arm64/` via `npm run package:mac`, then verify the Mac package signature, first-run defaults, inspection worker, file watcher, first-line save and draft recovery in a disposable profile. With the default terminal setting it also checks the terminal helper. Run `node scripts/desktop/packaged-mac.mjs "/path/to/Notes App.app"` directly to check an existing local build without rebuilding. |
| `npm run demo:gif` | Build and record the repository demo GIF (`docs/assets/demo.gif`) in a disposable workspace and Electron profile |
