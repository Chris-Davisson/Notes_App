# markdown-view

> **Process:** renderer.

## Purpose

Edits Markdown source in CodeMirror 6 with syntax hidden away from the caret. Markdown is the default for ordinary notes and an alternate view for Word, RTF and Kanban. Entered note and `.txt` cards also use this editor.

## Contract

The view takes `ViewRendererProps` ([`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts), `view: 'markdown'`); a board's entered note file card mounts it through `ViewServices.renderCardEditor`.

## How it works

- `writing.ts` tracks estimated prose words per note. Changes recount the touched lines, including joins and splits. The shared writing panel shows selected or total words, optional o200k_base token counts and the caret line and column. Standalone Markdown notes use `writing-width` and extra trailing space. Board cards omit the writing panel.

- **Syntax** (`syntax.ts`): CommonMark with GFM and a `WikiLink` inline extension, built from `commonmarkLanguage` without `markdown()` (avoids bundling HTML/CSS/JS language packs); Enter continues lists and quotes, Backspace removes their markup. `frontmatterEnd` locates a leading `---` block.
- **Preview** (`preview.ts`, `live-preview.ts`): `previewSpecs` walks the viewport's syntax tree and returns plain specs (hide, mark, line class, bullet, checkbox, image); `toDecorations` turns them into CodeMirror decorations. Block marks hide off lines the selection does not touch, inline marks hide off elements it does not touch, and all marks hide when unfocused. A view plugin rebuilds on edits, selection, viewport, focus, parse progress and `refreshLinks`; the Properties form is a block widget supplied by a state field. Focus is tracked in state (`focusedField`).
- **Surface** (`surface.ts`): one `EditorView` per mount (`kind: 'md'` for live preview, `kind: 'txt'` for plain wrapped lines on entered `.txt` board cards). Local edits go to `onText` at once; `setText` applies external text as one minimal change (`reload.ts`) with `addToHistory` off and clears CodeMirror history on external reloads or edits from a non-peer view. CRLF buffers set CodeMirror's line separator. Mod+click opens links and wikilinks through `rich-editor/context.ts`; links re-check when workspace files change. A fresh note starts below its frontmatter.
- **View** (`MarkdownView.tsx`): binds the surface to a buffer, following `reloaded` and `changed` events; the tab keeps caret and scroll per `viewKey`. A read-only buffer falls back to `CodeView`. `card` sizes it for a board card.
- **Editing** (`commands.ts`, `tables.ts`, `wiki-complete.ts`, `palette.ts`): mark wrapping, headings, quotes and checklist toggles as raw text edits; table cells, rows and columns; Tab and Shift+Tab between table cells or indenting and outdenting lines; `[[` completion from `rich-editor/link-candidates.ts`; palette *Table:* and *Checklist:* commands targeting the last focused Markdown surface.
- **Undo without a step limit**: the open editor's history keeps every step (`view-renderers/undo-budget.ts`) and drops its oldest steps when the shared workspace budget requires a cut. Peer panes pass their size estimate along with the history they share.
- **Undo across file switches**: keep CodeMirror history of unmounted, edited Markdown files in the workspace's shared editor undo cache (`buffer-store/editor-history.ts`), least recently used evicted first. Reuse it only for the same path and exact text. Mounted Markdown panes for the same path copy the matching CodeMirror history when they open and when a peer edits, undoes or redoes. Each pane keeps its own selection. The last pane to close caches the stack. Closing the workspace drops the cache. Entered Markdown file cards participate in the same history and budget as panes. `note-history.ts` owns the exchange. Only editable Markdown surfaces participate in the shared undo history.
- **Properties** (`properties.ts`, `properties-widget.ts`): the frontmatter shows as a form, one row per property with a field for its kind (text, number, checkbox, date, date and time, a list as chips; nested maps, multiline blocks and lists with per-item comments are edited in the source). Renaming, removing and **Add property** (pick a type, then a name) are on the rows. Each change rewrites only that property's lines, as one undoable edit, keeping inline comments on the property line, order and the quoting of untouched values; lists keep `[a, b]` or `- a` style. The form keeps the field you are typing in focused (`updateDOM` skips its own edits). **Edit as text** or moving the caret into it shows the YAML lines. Palette *Properties: Add Property* adds frontmatter to a note without any.
- **Moving images** (`image-drag.ts`): press and drag a shown image (`![](…)` or `![[…]]`) past `dragThresholdPx` to move its source. An image alone on its line moves as that line, between lines, with an accent line marking the gap; one that is its own paragraph takes one blank line along and gets blank lines where it lands. An image inside text moves to the character under the pointer. The editor scrolls near its top and bottom edges, Escape cancels, and the move is one undo step (`move.drop`). A press without movement places the caret, so the source shows as before. Not in read-only editors, and never into frontmatter.
- **Tidy tables** (`table-format.ts`, `table-tidy.ts`): with Settings → General → *Tidy Markdown tables* (`AppSettings.formatTables`) on, a GFM table is rewritten as an aligned grid (padded cells, delimiter dashes to the column width, alignment colons kept, wide characters counted double) when the caret leaves it or the editor loses focus, so it reads as a grid in Text view and other editors. Not on every keystroke or autosave, so columns do not jump while typing. Each tidy is one undo step. Palette *Table: Line Up All Tables in Note* does it on demand.
- **Styles** (`markdown-view.css`): document type scale and colors from design tokens, CodeMirror chrome, and completion popup.
- A search result's line arrives through `onReveal` (`view-renderers/reveal.ts`); `revealLine` moves the caret there and centers it.
- Performance marks: `markdown:mounted`; `app-shell` marks `markdown:loaded` when a restored session's chunk is ready.
- **Formatting bar & native right-click menu**: above non-card Markdown notes, renders `FormatToolbar` over `format.ts`'s adapter (text edits in `commands.ts`: `toggleWrap`, `setHeading`, `toggleList`, `toggleCodeBlock`, `setLink`, `toggleQuote`, `insertRule`, `insertTable`). Registers its container with `active-format.ts` (including on embedded `.md` board cards) so main's native right-click **Format** submenu targets only the focused editor.

**Side note** in the formatting bar adds a Markdown footnote with `shared/article/footnotes.ts`. It is off in properties and code. The editor applies the marker and definition in one transaction, using CodeMirror offsets and the document line separator.

## Scratch preview

Scratch opts into [stable.ts](stable.ts) with a CodeMirror compartment. It shares the Markdown parser and preview specifications. Selection and focus do not change the decorations. Hidden ranges are atomic. A complete parse runs on document changes, and Source removes the preview in place. [exact.ts](exact.ts) tracks each original line separator through edits and history. The selection copier emits escaped, allowlisted HTML and Markdown from the same range. [prompt-tags.ts](prompt-tags.ts) limits a tag alone on its line, such as `<rules>`, to that line so the Markdown after it is still formatted. Backspace at the start of a formatted line removes its mark. Scratch has no file buffer, table tidier, media resolver or shared note history.

## Dependencies

buffer-store, code-view (read-only fallback), rich-editor (`context.ts` link resolution and image URLs, `link-candidates.ts` for `[[`; both free of ProseMirror), command-palette (registry, through `ViewServices.registerCommands`), media-protocol (image URLs), `src/shared/references` (through `context.ts`)

## Budget rows owned

`keystrokeToPaint`, `enterCardRich` — values in `config/budgets.json`.

## Tests

`writing.test.ts` covers Markdown markers, link labels, selection text, contractions and multi-cursor edits. `scripts/desktop/layout.mjs` exercises the footer and Zen mode in Electron.

`image-drag.test.ts`: line and inline moves, paragraph spacing and drops that change nothing. `markdown-view.test.ts`: hidden and shown text and classes for every Markdown construct (focused and unfocused), editing commands and formatting adapter, table edits and Tab with CRLF preserved, minimal reloads, and `[[` completion options.

`note-history.test.ts`: undo order across panes, closing and reopening, clearing on reload, exact line endings and the budget.

`properties.test.ts`: reading every property kind and skipping comments, rewriting only the changed property with its list style and quoting, rename, remove and add, and quoting text YAML would misread. `table-format.test.ts`: table alignment, wide characters, escapes, and tidying through an editor state with CRLF.
