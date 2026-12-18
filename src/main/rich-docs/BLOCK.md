# rich-docs

> **Process:** main.

## Purpose

Converts Word and RTF documents to Markdown for the editor buffer and History. Saving converts the edited representation back to the original file format.

## Contract

`richDocToMarkdown` and `markdownToRichDoc` in [`index.ts`](index.ts); `richDocFormat` and `loadRichDocs` in [`format.ts`](format.ts). Bundled lazily in `dist-electron/md.cjs` with remark.

## Behavior

Existing nonempty native documents start in read-only preview. Edit a copy produces a new file from the converted representation. In-place editing needs an explicitly requested, verified native backup. Local History contains the Markdown representation only.

- **What survives.** Headings, paragraphs, bold, italic, strikethrough, inline code, links, line breaks, bulleted and numbered lists (nested), quotes, code blocks, horizontal rules, and tables. Fonts, colors, sizes, images, comments, footnotes, and tracked changes are not edited and are dropped from the body on save.
- **Word (`.docx`).** Reading follows paragraph styles (Heading 1–6, Title, Quote, Block Text, code styles), outline levels, numbering definitions, hyperlinks (relationships, anchors, and `HYPERLINK` fields), content controls, and tracked insertions. A paragraph entirely in a monospace font is code. Writing preserves the package's other parts (styles, theme, page setup, headers, footers, properties, media) and rewrites the body, `numbering.xml`, and hyperlink relationships, adding required styles if missing. Empty files get a minimal package.
- **RTF (`.rtf`).** Reading follows stylesheet names, `\ls`/`\ilvl` lists (TextEdit and Word), fields, tables, `\uN`, and code-page characters. Writing emits its own stylesheet; list markers are written as text so readers without list tables still display them, and stripped on read.
- **Views.** `.docx` and `.rtf` open in Rich (`view: 'rich'`) and switch to Markdown (plus read-only Office preview for `.docx`) (`src/renderer/view-renderers/rules.ts`).

## Dependencies

md-bridge (`parse.ts`, `stringify.ts`, `style.ts`), `node:zlib`

## Budget rows owned

none

## Tests

`rich-docs.test.ts`: Markdown survives write/read round trips in both formats, idempotent second round, non-ASCII text, empty files, Word package parts preserved.
