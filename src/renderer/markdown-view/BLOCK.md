# markdown-view

> **Process:** renderer.

## Purpose

The Markdown view: a CodeMirror 6 live-preview editor over a note's raw buffer, styling the file's own text as a document with Markdown syntax hidden away from the caret (`docs/VISION.md` Clarification 1). Default view for `.md`, `.markdown`, and `.mdx`; switchable on `.docx`, `.rtf`, and `.kanban`; also mounted for entered `.md`/`.txt` board cards.

## Contract

The view takes `ViewRendererProps` ([`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts), `view: 'markdown'`); a board's entered note file card mounts it through `ViewServices.renderCardEditor`.

## How it works

- `writing.ts` tracks estimated prose words per note. Changes recount the touched lines, including joins and splits. The shared writing panel shows selected or total words, optional o200k_base token counts and the caret line and column. Standalone Markdown notes use `writing-width` and extra trailing space. Board cards omit the writing panel.

- **Syntax** (`syntax.ts`): CommonMark with GFM and a `WikiLink` inline extension, built from `commonmarkLanguage` without `markdown()` (avoids bundling HTML/CSS/JS language packs); Enter continues lists and quotes, Backspace removes their markup. `frontmatterEnd` locates a leading `---` block.
- **Preview** (`preview.ts`, `live-preview.ts`): `previewSpecs` walks the viewport's syntax tree and returns plain specs (hide, mark, line class, bullet, checkbox, image); `toDecorations` turns them into CodeMirror decorations. Block marks hide off lines the selection does not touch, inline marks hide off elements it does not touch, and all marks hide when unfocused. A view plugin rebuilds on edits, selection, viewport, focus, parse progress and `refreshLinks`; the frontmatter strip is a block widget supplied by a state field. Focus is tracked in state (`focusedField`).
- **Surface** (`surface.ts`): one `EditorView` per mount (`kind: 'md'` for live preview, `kind: 'txt'` for plain wrapped lines on entered `.txt` board cards). Local edits go to `onText` at once; `setText` applies external text as one minimal change (`reload.ts`) with `addToHistory` off. CRLF buffers set CodeMirror's line separator. Mod+click opens links and wikilinks through `rich-editor/context.ts`; links re-check when workspace files change. A fresh note starts below its frontmatter.
- **View** (`MarkdownView.tsx`): binds the surface to a buffer, following `reloaded` and `changed` events; the tab keeps caret and scroll per `viewKey`. A read-only buffer falls back to `CodeView`. `card` sizes it for a board card.
- **Editing** (`commands.ts`, `tables.ts`, `wiki-complete.ts`, `palette.ts`): mark wrapping, headings, quotes and checklist toggles as raw text edits; table cells, rows and columns; Tab and Shift+Tab between table cells or indenting and outdenting lines; `[[` completion from `rich-editor/link-candidates.ts`; palette *Table:* and *Checklist:* commands targeting the last focused Markdown surface.
- **Styles** (`markdown-view.css`): document type scale and colors from design tokens, CodeMirror chrome, and completion popup.
- A search result's line arrives through `onReveal` (`view-renderers/reveal.ts`); `revealLine` moves the caret there and centers it.
- Performance marks: `markdown:mounted`; `app-shell` marks `markdown:loaded` when a restored session's chunk is ready.
- **Formatting bar & native right-click menu**: above non-card Markdown notes, renders `FormatToolbar` over `format.ts`'s adapter (text edits in `commands.ts`: `toggleWrap`, `setHeading`, `toggleList`, `toggleCodeBlock`, `setLink`, `toggleQuote`, `insertRule`, `insertTable`). Registers its container with `active-format.ts` (including on embedded `.md` board cards) so main's native right-click **Format** submenu targets only the focused editor.

## Dependencies

buffer-store, code-view (read-only fallback), rich-editor (`context.ts` link resolution and image URLs, `link-candidates.ts` for `[[`; both free of ProseMirror), command-palette (registry, through `ViewServices.registerCommands`), media-protocol (image URLs), `src/shared/references` (through `context.ts`)

## Budget rows owned

`keystrokeToPaint`, `enterCardRich` — values in `config/budgets.json`.

## Tests

`writing.test.ts` covers Markdown markers, link labels, selection text, contractions and multi-cursor edits. `scripts/desktop/layout.mjs` exercises the footer and Zen mode in Electron.

`markdown-view.test.ts`: hidden and shown text and classes for every Markdown construct (focused and unfocused), editing commands and formatting adapter, table edits and Tab with CRLF preserved, minimal reloads, and `[[` completion options.
