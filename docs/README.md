# Notes App — Documentation Index

Documentation index, precedence rules, and settled invariants for **Notes App**. Every document in this repository is live: descriptive of what exists today and prescriptive for how changes must be built.

## Files & Read Order (Humans & AI Agents)

1. **`../ARCHITECTURE.md`** — **Start here.** Live system-as-is architecture: shell modes, view routing, security rules, repo layout, build/packaging, and runtime conventions.
2. **`../src/contracts/`** — Authoritative typed APIs, events, and IPC allowlist (`../src/contracts/ipc.ts`).
3. **`../config/`** — Live visual tokens (`tokens.json`), behavioral tunables (`behavior.json`), and performance budgets (`budgets.json`).
4. **`../src/<process>/<block>/BLOCK.md`** — Per-block responsibilities, internals, dependencies, owned budget rows, and tests. Read only the blocks you are modifying.
5. **`VISION.md`** — Prescriptive design principles, non-goals, building-block philosophy, Performance Budget targets, Config Values reference table, architectural invariants (Clarifications 1–8), and Block Inventory.
6. **`RELEASE.md`** — Automated verification gates and checklists for taking builds from test-worthy (alpha/dogfooding) to release-worthy (signed public distribution).

## Rules for Working With Docs

1. **Document precedence.** When documents disagree, the winner is, in order: landed code, `../src/contracts/`, and `../config/`, then `../ARCHITECTURE.md`, then `VISION.md`, then `BLOCK.md`. Update affected contracts and docs in the same change as any behavioral, architectural, or config change.
2. **Keep docs live — no stale plans.** Delete superseded specs and abandoned directions instead of letting them drift. Docs describe current behavior and prescribe design rules; they are not changelogs or wishlists.
3. **Stop, don't guess.** If two live docs contradict each other or the code, resolve or report the contradiction instead of guessing.
4. **Cite, never copy.** `BLOCK.md` files cite config keys and budget row names by name, never numeric values. Live values live in `../config/`.
5. **Budgets are local gates.** Performance budget rows are measured by `npm run bench` on the reference machine (`../bench/README.md`).
6. **Mechanical drift check.** `npm run docs:check` (part of `npm test` and CI) verifies:
   - every `config/behavior.json` key matches `src/shared/config/schema.ts` and `VISION.md`'s Config Values table;
   - every budget row matches across `config/budgets.json`, `VISION.md`, probes, and `BLOCK.md`;
   - every `src/<process>/<block>/BLOCK.md` matches `VISION.md`'s block table and `ARCHITECTURE.md`'s `Implemented:` list;
   - every backticked repo path and markdown link exists on disk, and no stale config keys remain in docs.

## Settled Architectural Invariants

Core rules retained across all changes (do not break accidentally):

- **Standalone local-first app:** Plain files on disk, no database for app storage, optional per-workspace sync via a main computer or provider folder, no StrataCanvas migration or shared state (`VISION.md` §1 Non-Goals).
- **Single app window; buffers in renderer, disk in main:** Renderer never calls `fs`; every mutation goes through `write-path`; canonical paths are workspace-relative POSIX `WsPath` (`VISION.md` Clarification 4).
- **View routing (`src/renderer/view-renderers/rules.ts`):**
  - `.md` / `.markdown` / `.mdx` open in **Markdown** (live preview) by default and switch to **Article** (a read-first wiki page; the default for notes with `layout: article`) or raw **Text** (`code`); **Rich** is not offered, and **Kanban** appears only for `.md` files with Obsidian `kanban-plugin:` frontmatter.
  - `.txt` renders strictly as plain text (`code`); no Markdown or Rich modes are offered.
  - `.docx` and `.rtf` open in **Rich** (via `rich-docs`) and switch to **Markdown** (plus read-only Office **Preview** for `.docx`).
  - `.kanban` opens in **Kanban** and switches to **Markdown** or **Code**.
  - `.page` opens in **Page** (`view: 'page'`) and switches to **Board** or **Code**; `.canvas` opens in **Board** and switches to **Page** or **Code**.
  - `.html` / `.htm` open in **Web** (`workspace-web://`) or **Code**, never as a note.
- **Offline sandboxed HTML:** Root-level `.html` pages are scoped to their own file; subfolder pages are scoped to their folder; inline HTML/CSS/JS text nodes run under `WEB_INLINE_CSP` with zero disk access; no network, no network grants, no navigation out. The renderer's sole network exception is a YouTube embed from `youtube-nocookie.com`.
- **Live board cards:** Board HTML, PDF, video, and YouTube cards render live down to `liveCardZoom`; PDFs use Chromium's built-in viewer via `canvas-file://`.
- **Safe round-tripping for Rich docs & text cards:** Mdast offsets are UTF-16 string indexes; `md-bridge` saves patch verified slices down to list items and table rows before falling back to a reported whole-file diff; semantic gate ignores nesting order of co-extensive marks (`VISION.md` Clarification 1).
- **Single startup scan:** One `workspace-scanner` pass feeds `history`, `reference-index`, and `text-index`.
