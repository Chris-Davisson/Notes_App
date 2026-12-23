# Notes as HTML templates

For a working example, open the [software note](software-note.md) and choose **Docs**. For implementation details, see the [note-view guide](../src/renderer/note-view/BLOCK.md).

## The idea

```
Markdown ─┐
          ├─► one clean HTML tree ─► template ─► Reader, Wiki, Docs, Print…
HTML ─────┘   (in memory only)       (HTML layout + CSS)
```

Markdown and HTML files share four read-only layouts. Edit Markdown in **Markdown** or **Text** and HTML in **Code**. The separate **Web** view opens HTML in a sandbox.

## Rules

1. **The file is the original.** The tree is rebuilt from it and never saved.
2. **Source positions stay in the tree.** Wiki tasks use them to locate the original Markdown.
3. **Templates control presentation.** Each folder contains an HTML layout and CSS. App components can add interactions such as code tabs and section search. Register the view in `LOOKS` and import its stylesheet in the [template registry](../src/renderer/note-view/templates/index.ts).
4. **Only the app supplies interactions in these layouts.** HTML passes through an allowlist and renders as React elements. Scripts, page styles and event handlers from the file are discarded.

## Layers

| Layer | Where | Job |
| --- | --- | --- |
| Tree | `src/shared/note-html/tree.ts` | Element type, text and walking helpers |
| Sources | `src/shared/note-html/from-markdown.ts`, `from-html.ts` | Turn a file into blocks of semantic HTML |
| Note | `src/shared/note-html/note.ts` | Title, properties, figures, sections and numbered notes. The same rules for both sources |
| Draw | `src/renderer/note-view/draw.tsx` | Tree to React. Resolves images and links in the workspace. Board cards use it too |
| Templates | `src/renderer/note-view/templates/` | Each look has a folder containing `index.html`, `styles.css` and optional app components |
| View | `src/renderer/note-view/NoteView.tsx` | Fills the slots and runs the shared behaviour |

## Choosing a layout

| View | Saved name | Features |
| --- | --- | --- |
| Reader | `reader` | Typography, highlights, side notes and linked-note previews |
| Wiki | `article` | Info box, backlinks and Markdown AI tasks |
| Docs | `docs` | Searchable outline, code examples, linked-note previews, backlinks and expandable groups |
| Print | `print` | Single-column page with side notes at the end |

For Markdown, a per-file **Default** takes priority over the extension preference. With both unset, YAML frontmatter can request Wiki with `layout: article` or Docs with `layout: docs`. Obsidian Kanban notes open as boards. HTML files normally open in **Web**.

Each tab keeps its reading position when switching layouts. All four layouts can display a live buffer being edited in another pane. Undo belongs to the editor. Click an image to enlarge it, zoom in and drag to pan. Press Escape to return.

Templates ship with the app. Print provides an on-screen layout. For HTML extraction, a single visible article is preferred. When several articles share a page, the reader keeps them together in their main content area or body.

## Checks

The desktop tests cover switching looks, navigation, split-pane updates, Markdown side notes and undo isolation. [The layout test](../scripts/desktop/looks.mjs) also opens the starter note and checks its tabs, steps, API table and disclosures. Run them with `npm run test:desktop`.

## Writing software documentation

Open [the example](software-note.md) in **Docs**. Use **Markdown** or **Text** for editing. Add `layout: docs` to the YAML frontmatter for automatic opening unless a saved view takes priority.

Select **Aa** beside **On this page** or in the compact toolbar to customize Docs. **Reading** uses a narrower column, **Wide** gives examples and tables more room, and **Full width** uses the available width. Ordinary paragraphs keep a shorter line length. Turn off **Show outline on wide screens** to move section search into **Table of contents**. You can also change paper, typeface, text size, spacing, code size and default line wrapping. **Reset appearance** restores Docs defaults for this workspace. Reader preferences and the source file stay unchanged.

Use top-level headings through level three for navigation. With at least one section after the title, the outline appears on the right or under **Table of contents** in narrow panes. Search filters the outline by heading and section text. Press Enter to jump to the first result. The # button beside a Markdown section heading copies a local fragment for a link like `[Quick start](#quick-start)`. Hover over or focus a wiki link in the body to preview a linked Markdown note. Click to pin it or Cmd/Ctrl+click to open it. Click a local diagram to enlarge it, then zoom in and drag to pan.

Start a group on its own line and close it with `:::`. Leave a blank line on either side of the body for formatted text. Keep groups separate and put headings outside them.

| Opening line | Effect |
| --- | --- |
| `:::tabs` | Groups fenced examples. Put a tab label after each language, such as `sh npm`. |
| `:::details Troubleshooting` | Collapses the explanation under the supplied title. |
| `:::step Install the client` | Numbers expandable instructions in document order. |
| `:::api GET /health` | Groups a route's parameters, responses and examples. |

Add `{2,4-6}: Check these values` after a fence language or tab label to mark lines and include a short explanation. Copy always uses the raw code. Wrap only changes its display. Examples over 32,000 characters use plain text. Syntax highlighting supports JavaScript, TypeScript, JSX, TSX, JSON, HTML and CSS. Other languages still support wrapping and copying. Other looks show a group's titles and content without tabs or folding. HTML files support the outline and code controls, while the groups are specific to Markdown.
