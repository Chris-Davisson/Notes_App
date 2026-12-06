# view-renderers

> **Owning phase: Phase 3.** Process: renderer.

## Purpose

`(filePath, viewMode)` to a renderer, and the default view for every extension (VISION Clarification 3).

## Contract

[`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts)

## Dependencies

buffer-store, code-view, markdown-view, rich-editor, whiteboard-view, web-view, media-protocol (`canvas-file://` URLs), `src/shared/file-kind`

## Budget rows owned

`openNote` — values in `config/budgets.json`.

## Notes

- `rules.ts`: `.md` opens in Rich Note and can switch to Markdown or Code/Raw; `.txt` opens as Markdown and can switch to Rich or Code/Raw (changed 2026-12-05 from Phase 8 decision 1); `.docx` and `.rtf` open in Rich and can switch to Markdown (and `.docx` to its Office preview), through rich-docs (`src/main/rich-docs/BLOCK.md`); `.html` as Live Web, `.canvas` as Whiteboard, images, video, audio, PDF and `.csv` as Data/Media, anything else as Code/Raw. Every text file can switch to Code/Raw; SVG and CSV can switch between Data/Media and Code/Raw. `needsBuffer` says which views read the file's text, so the pane holds its buffer.
- Markdown is the markdown-view block's `MarkdownView` (Phase 8). Rich Note is the rich-editor block's `RichNoteView` (Phase 4). Live Web is the web-view block's `LiveWebView` (Phase 5).
- `MediaView.tsx`, `SpreadsheetView.tsx`, `StructuredDataView.tsx`, `BinaryStudios.tsx`: image (zoom, pixel grid, backdrop, hex toggle), interactive SVG, video (speed, loop, frame step) and audio (decoded waveform scrubber, speed, loop) through `canvas-file://`; PDFs in a `canvas-file://` frame shown by Chromium's viewer (Phase 5 decisions 17, 23); `.csv`, `.tsv`, `.psv`, `.jsonl` and `.ndjson` in an editable virtualized spreadsheet over the file's buffer; `.json` and `.geojson` in a collapsible editable tree and vector map; `.ipynb` in an editable notebook view; `.mermaid`, `.mmd` and `.excalidraw` in a diagram studio with one-click conversion to `.canvas`; `.obj`, `.stl` and `.ply` in an interactive 3D orbit viewport; `.zip`, `.tar`, `.tgz`, `.gz`, `.docx`, `.odt`, `.xlsx`, `.pptx` and `.epub` in an archive and formatted Office/EPUB reader; `.sqlite`, `.sqlite3` and `.db` in a read-only SQLite studio; `.ttf`, `.otf`, `.woff` and `.woff2` in a font specimen studio; `.wasm` and binary files in the WebAssembly and virtualized hex/strings inspector.
- A board gets `renderPage` (web-view's `LiveWebView`, unfocused, for live HTML cards) and `colorizeCode` (code-view's `colorizeLines`, its `monaco.ts` loaded on first use) from `ViewRenderer.tsx` (Phase 5 decisions 30, 32).
- Code-view, markdown-view, rich-editor and whiteboard-view stay lazy chunks; `preloadView` starts loading the chunk a restored tab needs before React asks for it, and for a rich tab also starts the md-bridge worker. A binary file asked for as Code/Raw shows a message instead of an editor.
- `reveal.ts` (Phase 6 decision 6): `requestReveal(path, line)` puts the caret on a line in every Markdown and Code/Raw view of the file showing now, and in one that mounts within five seconds (the one the search click opens).
- `viewKey` (the tab id) keys each Code/Raw, Markdown and rich editor's saved view state, so two tabs on one file keep their own scroll and selection.

## Tests

`rules.test.ts`: the default and allowed views for every extension rule, and which views hold a buffer. `csv.test.ts`: parsing and delimiter detection.
