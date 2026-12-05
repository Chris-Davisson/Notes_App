# markdown-view

> **Owning phase: Phase 8.** Process: renderer.

## Purpose

The Markdown view: a CodeMirror editor over a note's buffer, the file's own text styled as a document with its syntax hidden away from the caret (`docs/phases/phase-8-markdown-view.md` decisions 1–11).

## Contract

The view takes `ViewRendererProps` ([`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts), `view: 'markdown'`); a board's entered note card mounts it through `ViewServices.renderCardEditor`.

## How it works

- **Syntax** (`syntax.ts`): CommonMark with GFM and a `WikiLink` inline extension, built from `commonmarkLanguage` without `markdown()` (decision 2); Enter continues lists and quotes, Backspace removes their markup. `frontmatterEnd` finds a `---` block at the start, as md-bridge does.
- **Preview** (`preview.ts`, `live-preview.ts`): `previewSpecs` walks the syntax tree of the viewport and returns plain specs (hide, mark, line class, bullet, checkbox, image); `toDecorations` makes them decorations. Block marks hide off the lines the selection touches, inline marks off the elements it touches, all of them when unfocused (decision 3). A view plugin rebuilds on edits, selection, viewport, focus, parse progress and `refreshLinks`; the frontmatter strip is a block widget, so it comes from a state field. Focus is tracked in state (`focusedField`).
- **Surface** (`surface.ts`): one `EditorView` per mount. Local edits go to `onText` at once; `setText` applies outside text as one minimal change (`reload.ts`) with `addToHistory` off. CRLF buffers set CodeMirror's line separator. Mod+click opens links and wikilinks through rich-editor's `context.ts`; links re-check when the workspace's files change. A fresh note starts below its frontmatter.
- **View** (`MarkdownView.tsx`): the surface on a buffer, following `reloaded` and `changed` events; the tab keeps its caret and scroll (`viewKey`). A read-only buffer shows Code/Raw. `card` sizes it for a board card.
- **Editing** (`commands.ts`, `tables.ts`, `wiki-complete.ts`, `palette.ts`): mark wrapping, headings, quotes and checklist toggles as text edits; table cells, rows and columns; Tab and Shift+Tab between table cells or nesting list items; `[[` completion from rich-editor's `link-candidates.ts`; the palette's *Table:* and *Checklist:* commands for the editor that last had focus.
- **Styles** (`markdown-view.css`): the rich document's type scale and colours from tokens, CodeMirror's chrome and its completion list.
- A search result's line arrives through `onReveal` (view-renderers `reveal.ts`); `revealLine` puts the caret there and centres it.
- Performance mark `markdown:mounted`; app-shell marks `markdown:loaded` when a restored session's chunk is ready.

## Dependencies

buffer-store, code-view (read-only fallback), rich-editor (`context.ts` link resolution and image URLs, `link-candidates.ts` for `[[`; both free of ProseMirror), command-palette (registry, through `ViewServices.registerCommands`), media-protocol (image URLs), `src/shared/references` (through `context.ts`)

## Budget rows owned

`keystrokeToPaint`, `enterCardRich` — values in `config/budgets.json`. `openNote` and `coldStart` are re-verified with notes opening in the Markdown view.

## Tests

`markdown-view.test.ts`: the preview's hidden and shown text and its classes for every construct, focused and not; commands; table edits and Tab, CRLF kept; minimal reloads; `[[` options. End to end in `bench/scratch/run11.mjs`.
