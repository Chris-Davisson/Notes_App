# Notes App

Local-first, AI-native note-taking, OneNote-style Notebook, infinite whiteboard, Kanban board, and interactive workspace built with Electron, React, and TypeScript. Every note, `.page`, `.canvas`, `.kanban`, and HTML tool lives as a plain file in a regular folder on disk.

## Where to Start (Humans & AI Agents)

1. **[`ARCHITECTURE.md`](ARCHITECTURE.md)** — **Start here.** Authoritative description of how the system works today: shell modes, view routing, security rules, directory layout, build/packaging, and runtime conventions.
2. **[`src/contracts/`](src/contracts/)** — Typed APIs, events, and IPC channels (`src/contracts/ipc.ts` is the allowlist).
3. **[`config/`](config/)** — All design tokens (`tokens.json`), behavioral tunables (`behavior.json`), and performance budgets (`budgets.json`).
4. **`src/<process>/<block>/BLOCK.md`** — Short per-block behavior notes, dependencies, and test coverage. Read only the blocks you touch.
5. **[`docs/VISION.md`](docs/VISION.md)** & **[`docs/README.md`](docs/README.md)** — Prescriptive design principles, non-goals, architectural invariants, config/budget reference tables, and doc rules.

## What It Does Today

- Use **New** or `Mod+Alt+N` to start a Markdown note in Workspace or a Page in Notebook. The arrow beside **New** offers both formats, Canvas and Kanban. **Search** (`Mod+Shift+F`) finds saved text, including offscreen Page columns and Canvas cards.
- On folder switch, reload or quit, the app checks that pending edits were saved or copied to the original workspace’s History. **Review draft** opens the latest unsaved version beside the current file. Failed saves offer **Retry** and **Save a copy**.
- **Two shell modes:** **Workspace mode** (virtualized live file tree, split panes, tabs, terminal tabs, Recent Operations, Links panel) and **Notebook / Binder mode** (OneNote-style 2-column Sections → Pages binder over plain folders, single focused pane, persistent Settings gear).
- **Notes, plain text & Office docs:**
  - `.md` / `.markdown` / `.mdx` open in **Markdown** (CodeMirror live preview over the file's raw text with formatting toolbar and `[[` link completion) and switch to raw **Text** (Monaco).
  - `.txt` renders strictly as plain text in Monaco — no Markdown or Rich modes offered.
  - Existing Word and RTF documents open in a read-only Rich preview. Choose **Edit a copy** or **Back up & edit original**. The latter creates and verifies a byte-for-byte sibling before allowing edits. Conversion can lose pictures, comments, formatting and tracked changes. History stores converted text.
- **OneNote-style `.page` & infinite `.canvas` boards:** Both store standard JSON Canvas 1.0 (`nodes` + `edges`). `.page` opens as a 100%-scale paper sheet with click-anywhere plain-text → Markdown columns, interactive checkboxes, VS Code-style keyboard editing, local undo/redo, hover drag bars, and live media/YouTube/PDF/HTML embeds; `.canvas` opens as an infinite zoomable whiteboard with connectors, shapes, auto-layout, minimap, and presentation mode. Both switch between `Page`, `Board`, and `Code` views, and render self-contained inline HTML/CSS/JS text nodes live in sandboxed frames.
- **Kanban boards:** `.kanban` files (and `.md` files carrying Obsidian `kanban-plugin:` YAML frontmatter) open as drag-and-drop Kanban boards with Board/List layouts, `#tag` filters, due dates, WIP limits, and archives, switching cleanly to `Markdown` or `Code`/`Text`.
- **Live Web & Data/Media studios:** Sandboxed offline `workspace-web://` preview with hot-reload for `.html`/`.css`/`.js`, plus built-in viewers/editors for PDF, images/SVG, video/audio, CSV/TSV/JSONL spreadsheets, JSON/GeoJSON, Jupyter `.ipynb`, Mermaid/Excalidraw diagrams, 3D meshes, archives/Office/EPUB, read-only SQLite, fonts, and WASM/hex.
- **Safe co-editing with AI agents:** Mtime-checked atomic writes (`Auto-Save` or `Manual Save`), content-addressed local file history with Monaco diff & Restore, conflict-bar fatigue collapse, undoable cross-file moves with link rewriting, worker-thread full-text search, and one-click LLM Context Bundles.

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
| `npm test` | Run full Vitest suite (includes `docs:check` and markdown corpus gates) |
| `npm run docs:check` | Mechanically verify config keys, budget rows, blocks, and doc paths |
| `npm run bench:generate` | Generate deterministic `bench/workspace/` |
| `npm run bench` | Build and run performance budget probes on a fresh temporary workspace and profile |
| `npm run package:win` | Build unpacked Windows app in `release/win-unpacked/` (when cross-packaging from macOS using bundled prebuilds: `npx electron-builder --win dir --x64 -c.npmRebuild=false`) |
| `npm run package:mac` | Build unpacked macOS arm64 app in `release/mac-arm64/` |
