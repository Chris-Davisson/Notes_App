# view-renderers

> **Process:** renderer.

## Purpose

Selects a view for the file and loads its renderer. This block also contains the Kanban board, formatting controls, per-tab undo registration and data and media views.

## Contract

[`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts)

## Dependencies

buffer-store, code-view, article-view, markdown-view, rich-editor, whiteboard-view, web-view, media-protocol (`canvas-file://` URLs), `src/shared/file-kind`, `src/shared/kanban-format`, `src/shared/binary-formats`

## Budget rows owned

`openNote` — values in `config/budgets.json`.

## Behavior

`BinaryStudios.tsx` requests archive and read-only SQLite data through [write-path](../../main/write-path/BLOCK.md). SQLite table counts above `sqliteCountLimit` display a plus sign. Query results include a truncation flag. Over-limit input files and worker timeouts return an error message.

`FormatToolbar` keeps the editor selection on pointer presses. It uses the pane width to move secondary commands into a native popover. Below `compact-bar`, Bold and Italic remain visible beside More formatting.

`task-source.ts` registers the active Markdown or Page selection by tab and checks the path before capture. Kanban source links use the reveal mechanism to return to the selected line or column.

Kanban edits preserve the original source around cards, including prose, comments, blank lines and mixed line endings. The editor checks the draft’s source before applying changes and protects stale drafts in History. Search can reveal a matching task by source range or unique matching text.

- `src/shared/file-kind/views.ts` defines the extension rules and validates overrides. `MediaView` snapshots audio or video playback preferences on a focused open. Embedded cards and restored sessions do not opt into playback.
- `rules.ts`: `.md`/`.markdown`/`.mdx` normally open in Markdown (live preview). They can switch to Reader (long-form reading with local annotations), Article (automatic for `layout: article`, unavailable on Kanban notes) or raw Text (`code`, labeled `Text` via `viewLabelFor`); `.md` files bearing Obsidian `kanban-plugin:` YAML frontmatter auto-open in Kanban and include `Kanban` via `allowedViewsFor`; `.txt` renders only as plain text (`code`, no Markdown or Rich offered); `.docx` and `.rtf` open in Rich and switch to Markdown (plus Office preview for `.docx`), through `rich-docs` (`src/main/rich-docs/BLOCK.md`); `.html`/`.htm` open as Live Web (`web`, `code`); `.canvas` opens as Whiteboard (`board`, `page`, `code`); `.page` opens as Notebook Page (`page`, `board`, `code`); `.kanban` opens as Kanban Board (`kanban`, `markdown`, `code`); tabular, notebook, diagram, SVG, and text 3D files open as Data/Media (`media`, `code`); `.json`/`.har`/`.webmanifest` open as Code (`code`, `media`); images, video, audio, PDF, fonts, archives, Office/EPUB, SQLite, WASM, and binary open as Data/Media (`media`); anything else opens as Code (`code`). `needsBuffer` says which views read the file's text so the pane holds its buffer.
- `KanbanView.tsx`: lazy-loaded Obsidian-compatible plain-Markdown Kanban board (`src/shared/kanban-format`) over a live `FileBuffer` with `useBufferUndoRedo`. Supports Board/List layout switch, inline click-to-rename title (honoring `takeTitleFocus`), live search and `#tag` filtering, drag-and-drop cards & lanes, `**Complete**` auto-checking lanes, WIP limits, due date badges (`@{YYYY-MM-DD}`) with inline date picker, clickable `[[wikilinks]]`/Markdown links, *New note from card*, lane sorting, Archive drawer (`***` / `## Archive`), and persisted `%% kanban:settings` JSON preferences.
- `ReaderView` (`reader-view`), `ArticleView` (`article-view`), `MarkdownView` (`markdown-view`), `RichNoteView` (`rich-editor`), `CodeView` (`code-view`), `WhiteboardView` / `NotebookPageView` (`whiteboard-view`), `KanbanView`, and `HexBinaryStudio` load as lazy chunks; `preloadView` starts loading a restored tab's chunk early (and warms the `md-bridge` worker for `rich`). Binary files opened in a text view (`code`, `markdown`, `reader`, `article`, `rich`, `kanban`) fall through to `HexBinaryStudio` (Universal Hex & Binary Inspector).
- `MediaView.tsx`, `SpreadsheetView.tsx`, `StructuredDataView.tsx`, `BinaryStudios.tsx`: image (zoom, pixel grid, backdrop, hex toggle), interactive SVG, video (speed, loop, frame step), and audio (decoded waveform scrubber, speed, loop) through `canvas-file://`; PDFs in a `canvas-file://` frame shown by Chromium's built-in viewer; `.csv`, `.tsv`, `.psv`, `.jsonl`, and `.ndjson` in an editable virtualized spreadsheet over the buffer; `.json` and `.geojson` in a collapsible editable tree and vector map; `.ipynb` in an editable notebook view; `.mermaid`, `.mmd`, and `.excalidraw` in a diagram studio with one-click conversion to `.canvas`; `.obj`, `.stl`, and `.ply` in an interactive 3D orbit viewport; `.zip`, `.tar`, `.tgz`, `.gz`, `.docx`, `.odt`, `.xlsx`, `.pptx`, and `.epub` in an archive and formatted Office/EPUB reader; `.sqlite`, `.sqlite3`, `.db`, and `.db3` in a read-only SQLite studio; `.ttf`, `.otf`, `.woff`, and `.woff2` in a font specimen studio; `.wasm` and binary files in the WebAssembly and virtualized hex/strings inspector.
- The Default checkbox next to the pane view buttons stores a Markdown file’s preferred view in its reading place. It takes precedence over extension settings and automatic Article opening. Explicit editor navigation still targets the requested view.
- Reading places (`reading-places.ts`, `ReadingBar.tsx`): a PDF reopens at the page you were on and an EPUB at the chapter and scroll position, with bookmarks you add, list, jump to and remove from the reader's toolbar. Kept per workspace in app state (`reading.places`), not in the file, and moved along with renames. PDF pages come from main (`pdf:currentPage`, `pdf:goToPage`, `media-protocol`) every `readingPlacePollMs`; a frame that does not answer opens at `#page=N`.
- `ViewRenderer.tsx` supplies `renderPage` (`LiveWebView`, unfocused, for live HTML cards) and `colorizeCode` (`code-view`'s `colorizeLines`, Monaco loaded on first use) to boards and pages.
- `requestReveal(path, snippet)` in `reveal.ts` delivers a matching line or spatial target to mounted views and to a view that mounts shortly after. `requestTitleFocus(path)` and `takeTitleFocus(path)` focus the title on a newly created Page or Kanban board.
- `viewKey` (the tab id) keys saved scroll and selection state across tab switches.
- `FormatToolbar.tsx`: shared formatting bar mounted by `MarkdownView` and `RichNoteView` over each view's `FormatAdapter`.
- `active-format.ts`: tracks the currently focused editor's `(handler, container)` so native Electron right-click **Format** actions (`app:formatAction`) apply only when `container.contains(document.activeElement)` (used by `MarkdownView`, `RichNoteView`, `RichTextEditor`, and `NotebookPageView`).
- `undo-redo.ts` registers per-tab controls and tracks both stacks for structured studios. An edit from another view or a disk reload clears the local snapshots. Remounting with unchanged text restores them. `ReadingPane.tsx` instead joins the Markdown history (`markdown-view/note-history.ts`) and answers the tab's Undo while its lower editor is closed. It loads lazily to keep CodeMirror out of startup. When a page takes longer than `readingPageFrameMs` to rebuild, it waits for `readingPagePauseMs` without typing, or until someone clicks or types in it.
- `undo-budget.ts` estimates CodeMirror changes and measures serialized history on budget pressure. If it exceeds the available space, the oldest undo steps and then the furthest redo steps go until three quarters of that space is used. Markdown and the source fallback use this logic.
- `writing-status.ts` starts the shared tokenizer on a visible token count request. After the last counter closes or is hidden, it terminates the worker after `tokenWorkerIdleMs`. Page preloading loads the page view without starting the Rich worker.

## Tests

The [desktop suite](../../../scripts/desktop/run.mjs) checks that switching away from a Kanban file preserves undo and redo and restores the exact Markdown on disk.

`undo-budget.test.ts`: every step kept where CodeMirror alone keeps about 100, undo size estimates, trimming oldest undo then furthest redo steps, trimming after the update to three quarters of the budget, and no trim under the budget or after `stop`. `rules.test.ts`: default and allowed views for every extension rule, conditional Kanban on Obsidian `.md`, `viewLabelFor`, and `needsBuffer`. `csv.test.ts`: parsing and delimiter detection. `undo-redo.test.ts`: tab undo/redo registration and subscriptions. `reading-places.test.ts`: reading saved places, spots, bookmark order, following a folder move, and saving.
