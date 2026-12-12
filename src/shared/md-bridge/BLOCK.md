# md-bridge

> **Process:** shared.

## Purpose

Bidirectional `mdast` ↔ ProseMirror schema bridge, serializer handlers, block-range patcher, and link extraction (`docs/VISION.md` Clarifications 1 and 7). Powers `rich-editor` (`.docx`/`.rtf` and board inline text cards), `reference-index` move rewrites/confirmations, and `rich-docs`.

## Contract

[`src/contracts/md-bridge.ts`](../../contracts/md-bridge.ts)

## How it works

- **Parse:** `remark-parse` + `remark-frontmatter` + `remark-gfm`, followed by a transform splitting `[[wikilinks]]` out of text. Offsets are UTF-16 code-unit indexes into BOM-stripped text.
- **Schema:** `schema.ts`, the Rich Note schema. One top-level mdast node maps to one top-level editor node. Raw HTML, definitions, footnotes, and other unmodeled constructs become opaque `rawBlock` / `rawInline` nodes carrying their mdast subtree. Frontmatter is held aside outside the editor document.
- **Serialize:** `remark-stringify` with custom handlers for callouts, wikilinks, and two-space hard breaks. Re-serialized blocks inherit the style (bullet markers, emphasis chars, fences, table padding) of the text they replace.
- **Save:** top-level blocks align old-to-new so only changed blocks rewrite, and inside lists or unpadded tables only changed items or rows rewrite. Every candidate patch is re-parsed and verified against whole-file serialization; tiers try items/rows, then blocks, then blocks plus one neighbor, then a reported whole-file fallback.
- **Load / Open:** `load` runs the semantic gate eagerly; `open` defers `gate()` so `rich-editor` paints before gating.
- **Plain lines (`text.ts`):** `loadText` / `saveText` map one paragraph per line on `textSchema`, preserving untouched line endings.
- **Specs:** `schemaSpec` and `textSchemaSpec` are exported so `rich-editor` builds matching ProseMirror schemas.

## Dependencies

none

## Budget rows owned

none (see `fixtures/md-corpus/REPORT.md`)

## Tests

- `md-bridge.test.ts`: save behavior, semantic gate, mdast comparison, link extraction. `text.test.ts`: line-oriented round trips (empty, CRLF, mixed, trailing break) and `open`/`load` parity.
- `scripts/md-corpus/gates.test.ts`: semantic gate, patch gate, untouched-save bytes, and delete/insert over every file in `fixtures/md-corpus/`. `npm run corpus:report` regenerates `REPORT.md`.
