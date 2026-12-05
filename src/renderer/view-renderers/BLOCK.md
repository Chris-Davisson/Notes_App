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

- `rules.ts`: `.md` and `.txt` open as Markdown (Phase 8 decision 1), and `.md` can switch to Rich Note, `.html` as Live Web, `.canvas` as Whiteboard, images, video, audio, PDF and `.csv` as Data/Media, anything else as Code/Raw. Every text file can switch to Code/Raw; SVG and CSV can switch between Data/Media and Code/Raw. `needsBuffer` says which views read the file's text, so the pane holds its buffer.
- Markdown is the markdown-view block's `MarkdownView` (Phase 8). Rich Note is the rich-editor block's `RichNoteView` (Phase 4). Live Web is the web-view block's `LiveWebView` (Phase 5).
- `MediaView.tsx`: image, SVG, video and audio through `canvas-file://`; a PDF in a `canvas-file://` frame without a `sandbox` attribute, shown by Chromium's viewer, reloading when the mtime in its URL changes (Phase 5 decisions 17, 23); CSV as a virtualized table over the file's buffer, so an edit in a Code/Raw tab shows at once (`csv.ts`: quotes, doubled quotes, embedded newlines, `,` `;` or tab picked from the first line).
- A board gets `renderPage` (web-view's `LiveWebView`, unfocused, for live HTML cards) and `colorizeCode` (code-view's `colorizeLines`, its `monaco.ts` loaded on first use) from `ViewRenderer.tsx` (Phase 5 decisions 30, 32).
- Code-view, markdown-view, rich-editor and whiteboard-view stay lazy chunks; `preloadView` starts loading the chunk a restored tab needs before React asks for it, and for a rich tab also starts the md-bridge worker. A binary file asked for as Code/Raw shows a message instead of an editor.
- `reveal.ts` (Phase 6 decision 6): `requestReveal(path, line)` puts the caret on a line in every Markdown and Code/Raw view of the file showing now, and in one that mounts within five seconds (the one the search click opens).
- `viewKey` (the tab id) keys each Code/Raw, Markdown and rich editor's saved view state, so two tabs on one file keep their own scroll and selection.

## Tests

`rules.test.ts`: the default and allowed views for every extension rule, and which views hold a buffer. `csv.test.ts`: parsing and delimiter detection.
