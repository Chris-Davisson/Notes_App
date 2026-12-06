# rich-docs

> **Owning phase: none (added 2026-12-05 at Chris's request).** Process: main.

## Purpose

Word (`.docx`) and RTF documents edited as Markdown. write-path converts a document to Markdown when a buffer reads it and back when the buffer saves, so buffers, the rich editor, the Markdown view, autosave, Manual Save, conflicts and history all work on these files unchanged. history keeps their versions as Markdown too.

## Contract

`richDocToMarkdown` and `markdownToRichDoc` in [`index.ts`](index.ts); `richDocFormat` and `loadRichDocs` in [`format.ts`](format.ts). The converters ship in `md.cjs` with remark, loaded on first use.

## Behavior

- **What survives.** Headings, paragraphs, bold, italic, strikethrough, inline code, links, line breaks, bulleted and numbered lists (nested), quotes, code blocks, horizontal rules and tables. Fonts, colours, sizes, images, comments, footnotes and tracked changes are not edited: they are not shown, and a save drops them from the body.
- **Word.** Reading follows paragraph styles (Heading 1–6, Title, Quote, Block Text, code styles), outline levels, numbering definitions, hyperlinks (relationships, anchors and `HYPERLINK` fields), content controls and tracked insertions. A paragraph entirely in a monospace font is code. Writing keeps the package as it was (styles, theme, page setup, headers, footers, properties, media) and rewrites the body, `numbering.xml` and this block's hyperlink relationships; styles it needs and the document lacks are added. A new or empty file gets a minimal package.
- **RTF.** Reading follows the stylesheet's names, `\ls`/`\ilvl` lists (TextEdit and Word), fields, tables, `\uN` and code-page characters. Writing uses its own stylesheet; list markers are written as text, so readers without list tables still show them, and are stripped on read.
- **Views.** `.docx` and `.rtf` open in Rich, with Markdown (and the Office preview for `.docx`) a click away (`src/renderer/view-renderers/rules.ts`).

## Dependencies

md-bridge (`parse.ts`, `stringify.ts`, `style.ts`), `node:zlib`

## Tests

`rich-docs.test.ts`: Markdown survives a write and a read in both formats, a second round changes nothing, non-ASCII text, empty files, a Word package's other parts kept.
