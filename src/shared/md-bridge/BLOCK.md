# md-bridge

> **Owning phase: Spike S.** Process: shared.

## Purpose

mdast to editor schema and back, serializer handlers, block-range patcher, link extraction (`docs/VISION.md` Clarifications 1 and 7).

## Contract

[`src/contracts/md-bridge.ts`](../../contracts/md-bridge.ts)

## How it works

- **Parse:** `remark-parse` + `remark-frontmatter` + `remark-gfm`, then a transform that splits `[[wikilinks]]` out of text. Offsets are UTF-16 indexes into the BOM-stripped text.
- **Schema:** `schema.ts`, the draft Rich Note View schema Phase 4 starts from. One top-level mdast node maps to exactly one top-level editor node. Raw HTML, definitions, footnotes and anything else outside the schema become `rawBlock` / `rawInline`, which carry the mdast subtree. Frontmatter is held aside, never in the editor document.
- **Serialize:** `remark-stringify` with handlers for callouts, wikilinks and two-space hard breaks. A re-serialized block copies the style (bullets, emphasis characters, fences, table padding, and so on) of the text it replaces.
- **Save:** top-level blocks are aligned old-to-new; only changed blocks are rewritten, and inside a list or an unpadded table only the changed items or rows. Every candidate patch is re-parsed and must equal the whole-file serialization; the first tier that verifies wins: items/rows, then blocks, then blocks plus one neighbour, then a reported whole-file fallback.
- **Load** runs the file's own semantic gate; a failure means the note opens in Raw view. `open` is `load` with the gate deferred until `gate()` is called (Phase 4 decision 3), so the rich editor paints first.
- **`.txt`** (`text.ts`, Phase 4 decision 7): `loadText` makes one paragraph per line on `textSchema`; `saveText` aligns old and new lines, keeps each kept or edited line's own line break, gives inserted lines the file's majority break, and rewrites nothing else.
- **Specs**: `schemaSpec` and `textSchemaSpec` are exported so the rich editor builds its schemas from them.

## Dependencies

none

## Budget rows owned

none (Phase 4's `openNote` and `keystrokeToPaint` depend on it; see `fixtures/md-corpus/REPORT.md`)

## Tests

- `md-bridge.test.ts`: save behaviour, gate, comparison, link extraction. `text.test.ts`: `.txt` round trips (empty, CRLF, mixed, trailing break), one-line changes, inserted and deleted lines; `open` returns the same document and gate as `load`.
- `scripts/md-corpus/gates.test.ts`: semantic gate, patch gate, untouched-save bytes, delete/insert, over every file in `fixtures/md-corpus/`. `npm run corpus:report` regenerates `REPORT.md`.
