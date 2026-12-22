# reader-view

> **Process:** renderer.

## Purpose

Read long Markdown notes with a bounded column, section navigation, footnotes and local annotations. Reader loads on demand.

## Contract

`ReaderView` accepts `ViewRendererProps` for the `reader` mode. The pane holds the file buffer. Edit or a double-click opens the shared Markdown editor below the page at the requested source line. Done or Escape closes the editor.

## Behavior

- `book.tsx` parses the buffer once, extracts the title, summary and headings and renders the blocks and footnotes with the shared Markdown renderer. Wiki previews use the live buffer or a bounded file preview.
- `layout.ts` restores the block and fractional offset, tracks the active heading and estimates remaining time at 230 words per minute. Margin groups stack in document order. Narrow panes reveal footnotes and previews inline.
- `annotations.ts` anchors highlights to a quote and text offset, excluding margin text. After a change a unique quote can relocate the highlight. Unmatched highlights remain accessible at the end of the note.
- Standalone images and the Wiki image or cover appear in the right margin on wide panes. Narrow panes, image-only notes and the inline preference keep figures in the text. The shared renderer still resolves files and controls SVG playback. `ImageViewer.tsx` enlarges an already resolved image in a modal dialog. Linked images retain their link behavior.
- `preferences.tsx` offers eight paper previews and a setting to follow the app. Letter and word spacing are percentages of the font size and leave code spacing unchanged.
- Local workspace state stores appearance in `reader.preferences` and positions and annotations in `reading.places`. The reading store follows in-app renames.

## Dependencies

buffer-store, view-renderers, article-view, markdown-view, whiteboard-view, rich-editor, md-bridge

## Budget rows owned

none

## Tests

`book.test.tsx` covers source lines, titles, definitions, previews and highlight relocation. `scripts/desktop/reader.mjs` exercises wide and narrow panes, editing and restart in an isolated profile.
