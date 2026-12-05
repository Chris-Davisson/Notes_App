# whiteboard-view

> **Owning phase: Phase 2.** Process: renderer.

## Purpose

The infinite canvas ported from StrataCanvas (`InfiniteCanvas.tsx`, `CanvasNode.tsx`, `ConnectorLayer.tsx`, `cards/`, `utils/geometry.ts`; VISION §2), rendering a canvas-document. A `.canvas` file opens in a tab in Whiteboard view (view-renderers).

## Contract

`WhiteboardViewProps` and `WhiteboardFiles` in [`src/contracts/views.ts`](../../contracts/views.ts); the document API in [`src/contracts/canvas.ts`](../../contracts/canvas.ts); `TREE_DRAG_TYPE` in [`src/contracts/file-tree.ts`](../../contracts/file-tree.ts); `mediaUrl` in [`src/contracts/media-protocol.ts`](../../contracts/media-protocol.ts). `renderPage` and `colorizeCode` on `WhiteboardViewProps` come from view-renderers (Phase 5 decisions 30, 32).

## Behavior

- **Viewport.** Pan and zoom are local state, so a gesture re-renders the canvas component only. Wheel zooms at the cursor, a trackpad pans, Ctrl/Cmd+wheel always zooms; zoom stays within `canvasMinZoom`–`canvasMaxZoom`. Left drag on empty board or middle drag anywhere pans. The viewport is kept per board in workspace app state (`whiteboard.viewport:<path>`) when the board closes; a board with none opens fitted to its content.
- **Culling.** Cards mount within `cullingMarginPx` of the viewport (divided by sparseness, below), on a coarse grid and zoom step so the mounted set changes every few hundred pixels of a gesture, not every event. Card and group element lists are memoized, so a pan inside one cell re-renders no card.
- **Detail.** Below `lowDetailZoom` cards are plain blocks and edges are drawn as one path per color with no labels or hit targets, except live cards (`isLiveCard`: HTML, PDF and video files, YouTube links), which keep their content down to `liveCardZoom` and do not remount when the zoom crosses `lowDetailZoom` (Phase 5 decision 27). Newly mounted cards start as blocks and turn to full detail `cardUpgradesPerFrame` per frame, those on screen first. Only the entered card takes input: live frames and video in other cards have no pointer events (decision 29). Only the entered card casts a shadow. A sparse board keeps detail further out: with fewer cards than `detailCardBudget` (groups not counted), `lowDetailZoom` and `liveCardZoom` are multiplied by cards ÷ budget (at least 1/16) and the culling margin divided by it (`sparsenessOf`).
- **Cards.** Text nodes show their Markdown formatted (React elements from md-bridge's mdast, never an HTML string; links inert; workspace images through `canvas-file://`, relative to the board; wikilinks marked resolved, ambiguous or broken; renderings cached by text) in the rich editor's markup and `rich-doc.css`, so an inert card looks like the entered one, and, entered, edit it in the rich editor (`renderTextEditor`, Phase 4 decision 12). File nodes: notes show a formatted preview in the same markup, `.txt` one paragraph per line, and other text a coloured one (`CodePreview` in `FileCard.tsx`, ported from StrataCanvas: plain text at once, then up to 300 lines coloured through `colorizeCode`, Phase 5 decision 32) (`fs:readPreview`, `cardPreviewBytes`, cached per board by path and mtime); images, video and audio stream through `canvas-file://`; a web page runs live in web-view's frame (`renderPage`, decision 30) and a PDF in a `canvas-file://` frame with Chromium's viewer (decision 31); boards show a static placeholder; Open shows the file in the active pane. Entered, a note or `.txt` card mounts the Markdown editor (`enterCardRich`, Phase 8 decision 5) and a code card Code/Raw (Phase 3 decision 8, `enterCardMonaco`), on the file's shared buffer, through `renderCardEditor`; the card holds the buffer while entered, and leaving it disposes the editor. File kinds come from `src/shared/file-kind`. A missing target keeps its place and offers *Locate* (same-name files first, then any path typed). Link nodes show the URL and open it in the system browser; a YouTube video link (`src/shared/youtube`) plays in the card from `youtube-nocookie.com`, in a frame sandboxed `allow-scripts allow-same-origin allow-popups allow-presentation` (decisions 33, 35). Groups are an area with a label; only the label takes the pointer.
- **Edits**, each one canvas-document command: drag (a group takes what lies inside it), resize (not below `minCardSize`; the handle follows the pointer in world space, and the wheel while a handle is held scrolls the board, never zooms it, so a card can be stretched past the edge of the view), *Fit* on a PDF card or a double-click on its resize handle (the card takes the height that shows every page in Chromium's viewer, and narrows when the viewer would stop at 100% and leave space beside the pages: `fs:pdfPages`, `pdf-fit.ts`; PDF frames open with `#navpanes=0`, so no thumbnail sidebar takes width), connect from a port to a card (or group), double-click the board for a new card (`newCardSize`), *+ Video* for a YouTube link node (twice `newCardSize`'s width, 16:9 below its header; a link naming no video gets a notice, decision 34), edit a card's text, a group's or an edge's label, Delete, Ctrl+G group, drop a file from the tree. A drag or resize draws from local overrides and lands as one command at the end. Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Esc leaves a card or clears the selection, Enter enters the selected card, Ctrl+A selects all.
- **Bundle** (Phase 6 decision 8): the toolbar's Bundle button hands the selected node ids to `onBundle`; app-shell builds and shows the bundle.
- **Extract to Note File** (Phase 2 decision 4): the selected text card's text becomes a note beside the board, named from its first line (`note-name.ts`; deduplicated like Duplicate), created through app-shell's `createNote`; then one `replace` command swaps the card for a file card. Undo brings the text card back and leaves the note.

## Dependencies

canvas-document, media-protocol (through URLs), buffer-store, md-bridge, config (`liveCardZoom` and the canvas keys), app state, `src/shared/youtube`; web-view and code-view only through `renderPage` and `colorizeCode`

## Budget rows owned

`panZoom`, `boardMemory` — values in `config/budgets.json`. Probes: `scripts/bench/probes/pan-zoom.ts`, `board-memory.ts`.

## Tests

`geometry.test.ts` (sides, curves, resize, zoom, fit, culling by margin and grid), `markdown.test.tsx` (formatting shown, links and HTML inert, cache), `note-name.test.ts`. Interaction is checked end to end against the built app and by the probes.
