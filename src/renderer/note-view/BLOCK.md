# note-view

> **Process:** renderer.

## Purpose

Show a Markdown or HTML file as formatted HTML in one of several looks. Reader, Wiki, Docs and Print are templates over the same HTML tree and share one view.

## Contract

`NoteView` accepts `ViewRendererProps` for the modes in `LOOKS` ([`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts)). `page-text.ts` follows the source buffer in every look, including edits in another pane. `NoteCard` shows a note as an inert wiki card on a Page or Canvas. `draw` turns HTML nodes into React for every formatted view, including board text.

## Adding a look

1. Add its name to `LOOKS`. The key is saved with tabs and default views, so keep it once released.
2. Add `index.html` and `styles.css` to `templates/<name>/`, and import the stylesheet in `templates/index.ts`. Start its selectors with `.look-<name>`.

Print is the smallest example. `looks.test.tsx` checks each look automatically.

The HTML holds one `<main>`, which scrolls, and one `<article>`, which is the page. A `<header>` in the article marks where reading starts. Other elements keep their tag and class. A wrapper whose slots are all empty is left out.

| Slot | Shows | Attributes |
| --- | --- | --- |
| `<note-title>`, `<note-summary>`, `<note-tags>` | The title, summary, and aliases with tags | |
| `<note-cover>` | The `image` or `cover` property | |
| `<note-facts>` | An info box of the other properties | `cover` includes the picture |
| `<note-contents>` | Headings through level three | `title` lists the title first, `heading` names the list, `smooth` animates jumps, `collapsible` expands the outline in place and `card` keeps a static outline for embedded cards |
| `<note-body>` | The text | `part="lead"` stops at the first heading, `part="rest"` starts there |
| `<note-notes>` | Side notes in a list | `heading` |
| `<note-backlinks>` | Notes that link here | `heading` |
| `<note-bar>` | A toolbar | `show` picks from `contents place time appearance` |
| `<note-pinned>` | A pinned preview | |

`data-tools` on `<article>` turns on `margin` (side notes and pictures), `highlights`, `previews`, `examples` (Docs code controls, section search, heading links and Markdown groups) and `tasks` (local AI tasks on right-click). For templates with `previews`, `--beside: 1` on `.note-page` enables hover and focus previews. Reader sets it on wide pages. Docs sets it at every width and shows previews inline.

## Behavior

- The HTML comes from [`src/shared/note-html`](../../shared/note-html/note.ts), built from the file in memory and never saved. Markdown and HTML share its rules for titles, figures, sections and note numbers. HTML goes through an allowlist. Scripts, styles, forms, frames, `nav` and event handlers are dropped.
- HTML extraction skips hidden and discarded subtrees. A single visible article is read on its own. Multiple articles stay together inside their main content area or body. An empty article falls back to its container, and an empty `<main>` falls back to the body. A picture alone counts as content. Empty anchors and layout placeholders do not. Fragment links use targets scoped to the current page so split panes can display the same IDs.
- A heading promoted to the title keeps its links and citations. Title citations are numbered before body citations.
- Reader, Wiki, Docs and Print are read-only. Switch to Markdown or Text to edit a note, or Code to edit HTML.
- Citations open the note beside the block when the look has margins, otherwise the note in the list. Escape and ↩ go back. Contents moves the focus with the page.
- `layout.ts` keeps the place by block. Each tab keeps its own place through edits and changes of look, and the last one is saved for the next opening. It also stacks margin groups and estimates remaining time at 230 words per minute.
- `annotations.ts` anchors highlights to a quote, offset and up to 32 characters of context on each side. Unmatched highlights stay at the end of the page.
- `preferences.tsx` offers paper colors and type settings where the toolbar has `appearance`. Reader and Docs use separate workspace keys, `reader.preferences` and `docs.preferences`. Docs adds page width, outline visibility, code size and default wrapping. Individual examples can override wrapping. Places and highlights use `reading.places`.
- `task-menu.tsx` finds the section, paragraph, lead or info box under a right-click. Without an applicable task, the native menu opens.

## Dependencies

buffer-store, reference-index (through IPC), view-renderers, rich-editor (link resolution, `rich-doc.css`), md-bridge

## Budget rows owned

none

## Tests

`src/shared/note-html/note-html.test.ts` covers both sources, positions, numbering and hostile or broken HTML. `looks.test.tsx` runs the same checks on every template and covers cards, covers, previews and highlight relocation. In `scripts/desktop/`, `looks.mjs` covers Print, HTML files, changing looks, Docs interactions and the software note starter, `reader.mjs` covers Reader and restarts, `reading-navigation.mjs` covers contents, citations, read-only behavior and narrow panes, and `reading-undo.mjs` checks that a read-only pane reflects changes and leaves undo to the editor.

## Interactive documentation

The Docs template owns its code examples, search and Markdown directives in [templates/docs](templates/docs/). The [Docs components](templates/docs/interactions.tsx) group rendered blocks while preserving a slot for each original block in the shared reading layout. The source, cards and other looks stay unchanged. See the [software note](../../../docs/software-note.md) for examples. Only application components supply behavior. Fence metadata, labels and annotations are plain text.
