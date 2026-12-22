# Phase 1 · Shared note interpretation

> **Historical record.** This document describes earlier editing experiments. Reader, Wiki, Docs and Print are now read-only. See [current layouts and editing behavior](note-templates.md#choosing-a-layout).

- [x] Review the design conversation and audit both builders, source editing and margin actions.
- [x] Run common fixtures against both views.
- [x] Share title, metadata, section and figure interpretation and full-file positions.
- [x] Align footnote handling and stabilize highlight anchors.
- [x] Verify cards, editor and desktop layouts. Record results and limitations.

At the time of this phase, the working tree included the rollback to the lower Markdown editor and new Reader margin controls.

## What shipped

Reader, Wiki and Wiki cards use a shared `prepareNote` (now [readNote](../src/shared/note-html/note.ts)) because both builders repeated the same parsing, header handling, block selection and definition lookup. Each build derives its data from the current Markdown text. Nothing persists a second document, and no files need conversion. Each view still chooses its own layout and renders safe React elements. Wiki keeps source excerpts for article tasks.

- A title property wins. Otherwise the first visible block can supply an H1, followed by a filename fallback. A distinct leading H1 stays in the body. Comparison uses plain heading text, NFC, whitespace and case normalization. Only top-level H1 through H3 enter navigation.
- Standalone figures prefer explicit image titles, then descriptive alt text or wiki aliases. Filenames, generic labels and numeric sizes are suppressed as fallback captions. The existing resolver handles images. Reader chooses side or inline placement. Wiki keeps inline figures and the info box. Cards have no reading controls.
- Positions count UTF-16 units from the start of the file, including properties, a leading byte order mark and CRLF. The lower Markdown editor remains the only text editor in the reading views.
- The first definition wins. Visible citations receive numbers before nested citations. A visited set stops cycles. Reader shows one entry per block per note. The × label indicates multiple direct citations, which are removed together in that block. Other uses preserve the definition. Nested-only entries are edited through Markdown. If duplicate definitions exist, only the first is eligible for cleanup. The margin and Markdown toolbar share ID allocation, blank separators and multiline indentation.
- Highlights skip generated controls and citation numbers. New highlights retain up to 32 characters on either side of the quote in local workspace state. Old highlights still use offset and quote. Unresolved highlights stay available at the end of the page.

## Verification

Six of the initial eight shared fixtures failed before implementation. The final suite passed all 945 tests in 114 files, including cross-view, board card, source range, footnote, cover and highlight tests. Type checking, lint, documentation checks, whitespace checks and Electron and renderer builds passed. Vite still warns about large bundles.

The isolated Reader desktop run covered wide and narrow layouts, image placement, margin actions, footnote navigation, selection across a citation, the lower editors, undo and redo, per-file defaults, reopening and saved Markdown. The source-views desktop run covered switching views, CRLF, SVG playback and recovery. The initial Electron launch exited before the start pane appeared. The rebuilt app passed. Other desktop suites were not run.

## Follow-up · One undo history per file

Margin changes used a separate snapshot stack, so a margin change and a lower editor edit cleared each other's undo, in one pane or two. Undo was also unavailable after Done. Reader and Wiki panes now join the history that Markdown panes share. Undo in one pane can reverse a change made in another. A disk reload, or an edit from Text or another unrelated view, still clears it.

`scripts/desktop/reading-undo.mjs` covers these cases and the Round 3 typing test in Reader/Reader, Reader/Wiki, Wiki/Reader and Wiki/Wiki. All 953 unit tests and the ten existing desktop suites passed, as did the Markdown tab checks against the development build. The packaged app was not built.

## Limits and Phase 2

TOML reading covers simple root scalars and inline lists. Property editing and automatic view routing retain their existing YAML rules. Ambiguous highlights can remain unplaced after changes. There is no general Markdown round trip through HTML. The review paper remains a historical discussion.

For Phase 2, compare semantic HTML and CSS in the two layouts using these fixtures. Start with figures, captions, navigation and note references. Check keyboard navigation, narrow panes and the source jump for each before changing more markup. Keep Markdown authoritative and measure actual rendering costs before considering an incremental model.
