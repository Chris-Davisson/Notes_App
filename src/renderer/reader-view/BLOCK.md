# reader-view

> **Process:** renderer.

## Purpose

Read long Markdown notes with a bounded column, section navigation, footnotes and local annotations. Reader loads on demand.

## Contract

`ReaderView` accepts `ViewRendererProps` for the `reader` mode. The pane holds the file buffer. Edit or a double-click opens the Markdown editor below the page. Double-click another passage to jump to its source. Done or Escape returns to reading.

## Behavior

- `book.tsx` uses the shared article-view `prepareNote` for the title, summary, headings, figures and footnotes and renders the blocks and footnotes with the shared Markdown renderer. Wiki previews use the live buffer or a bounded file preview.
- The margin × removes all direct citations of that note in the selected block. Other blocks retain their references. Nested-only notes have no removal control. The + menu inserts Markdown images or footnotes after checking the buffer snapshot.
- `margin-keys.ts` holds the `addToMargin` command (Mod+Alt+M), which app-shell registers. It focuses the + of the paragraph holding focus, or the first one on screen, at any pane width. Up and Down move between paragraphs and Escape goes back. The + buttons are not Tab stops.
- `layout.ts` restores the block and fractional offset, tracks the active heading and estimates remaining time at 230 words per minute. Margin groups stack in document order. Narrow panes reveal footnotes and previews inline.
- `annotations.ts` anchors highlights to a quote, offset and up to 32 characters of context on each side. The index skips controls, footnote numbers and margin text. A unique quote or contextual match can relocate a highlight. Unmatched highlights remain accessible at the end of the note.
- Standalone images and the Wiki image or cover appear in the right margin on wide panes. Narrow panes, image-only notes and the inline preference keep figures in the text. The shared renderer still resolves files and controls SVG playback. `ImageViewer.tsx` enlarges an already resolved image in a modal dialog. Linked images retain their link behavior.
- `preferences.tsx` offers eight paper previews and a setting to follow the app. Letter and word spacing are percentages of the font size and leave code spacing unchanged.
- Local workspace state stores appearance in `reader.preferences` and positions and annotations in `reading.places`. The reading store follows in-app renames.

## Dependencies

buffer-store, view-renderers, article-view, markdown-view, whiteboard-view, rich-editor, md-bridge

## Budget rows owned

none

## Tests

`book.test.tsx` covers source lines, titles, definitions, previews and highlight relocation. `scripts/desktop/reader.mjs` exercises wide and narrow panes, editing and restart in an isolated profile. `scripts/desktop/reading-undo.mjs` checks undo between margin changes and the lower editor, and typing and undo in every Reader and Wiki split. `scripts/desktop/reading-navigation.mjs` checks Contents, citations, source jumps and narrow panes in both views, and the margin shortcut in Reader.
