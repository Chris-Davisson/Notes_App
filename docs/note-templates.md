# Notes as HTML templates

> **Status:** built on the `note-templates` branch. [Progress](#progress) says what is left. The recipe for a new look is in the [note-view guide](../src/renderer/note-view/BLOCK.md).

## The idea

```
Markdown ─┐
          ├─► one clean HTML tree ─► template ─► Reader, Wiki, Print…
HTML ─────┘   (in memory only)       (HTML layout + CSS)
```

A file has one Markdown editor and one Text view. Every formatted view is a template over the same HTML tree.

## Rules

1. **The file is the original.** The tree is rebuilt from it and never saved.
2. **Every element remembers its source line and offsets.** Print can use these positions to open the original Markdown at the selected line.
3. **A template is a layout file and a stylesheet.** The layout places slots. A new look needs no other app code besides its line in the list of views.
4. **Nothing in a note can run.** HTML goes through an allowlist and is drawn as React elements, never inserted as markup.

## Layers

| Layer | Where | Job |
| --- | --- | --- |
| Tree | `src/shared/note-html/tree.ts` | Element type, text and walking helpers |
| Sources | `src/shared/note-html/from-markdown.ts`, `from-html.ts` | Turn a file into blocks of semantic HTML |
| Note | `src/shared/note-html/note.ts` | Title, properties, figures, sections and numbered notes. The same rules for both sources |
| Draw | `src/renderer/note-view/draw.tsx` | Tree to React. Resolves images and links in the workspace. Board cards use it too |
| Templates | `src/renderer/note-view/templates/` | One `.html` and one `.css` file per look |
| View | `src/renderer/note-view/NoteView.tsx` | Fills the slots and runs the shared behaviour |

## Decisions

- The views stay separate choices in the pane header (`reader`, `article`, `print`), so saved tabs, per-file defaults and `layout: article` keep working.
- Reader and Wiki are read-only. Only Print offers a lower Markdown editor.
- HTML files are read-only in the templates. Switch to Code to edit them.
- The HTML parser is the `@lezer/html` parser already used by the editor. It keeps source positions, which `DOMParser` does not.
- Optional behaviour is named by the template in `data-tools`, so a look can leave it out.
- A tab keeps its place when the look changes. Before, Wiki forgot its place on restart and Reader panes on the same file could move each other.
- Article is now labelled Wiki. Its saved name is still `article`.
- The app says "side note" everywhere. In the file it is still a Markdown footnote, so other apps can read it.
- Pictures enlarge on click in every look, not only in Reader.
- AI tasks get the lead as written, without link definitions from the end of the file.

## Progress

- [x] HTML layer for Markdown and HTML, with tests
- [x] Draw layer, and board cards moved onto it. Output matched the old renderer on all the Markdown in this repository
- [x] Template layer and `NoteView`
- [x] Reader and Wiki as templates, with the old suites passing. Only their selectors changed
- [x] Print, as a template only. It needed no other code
- [x] HTML files open in the templates
- [x] `article-view` and `reader-view` removed
- [x] Full checks, typing speed measured, block docs updated

Not done:

- Templates are built in. Letting people add their own needs a place to keep them and a check on their HTML and CSS.
- Print is a look on screen. There is no print or PDF command yet.
- Messy web pages are only as good as their markup. An `<article>` or `<main>` helps, because the rest of the page is left out.
- Windows and VoiceOver were not tested, and the packaged app was not built.

## Checks

All 974 unit tests passed, with types, lint and the doc check. Every desktop suite passed on macOS against the development build, and `looks.mjs` was added for Print, HTML files and changing looks. 20,000 random notes had side notes removed without breaking a citation.

## Typing speed

Historical measurements before Reader and Wiki became read-only. Median time from a key press in the lower editor to the next painted frame. The budget (`keystrokeToPaint`) is 33 ms.

| Words | Reader, before | Reader | Wiki, before | Wiki | Print |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 10 ms | 9 ms | 8 ms | 7 ms | 7 ms |
| 5,000 | 17 ms | 15 ms | 8 ms | 9 ms | 8 ms |
| 20,000 | 34 ms | 31 ms | 9 ms | 13 ms | 13 ms |
