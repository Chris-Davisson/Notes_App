# Spike S — Markdown Round-Trip & Block-Range Patching

> **Status: DONE.** Both gates pass on every corpus file; see `fixtures/md-corpus/REPORT.md`. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

Prove or disprove the zero-markup premise before the app is built around it: a standalone `remark`/mdast bridge that round-trips the fixture corpus and patches only edited blocks, passing both gates in `../VISION.md` Clarification 1 on every corpus file.

A failed gate is a plan-level finding to report, not a bug to route around.

## Depends on

Nothing. Plain TypeScript + Vitest. No Electron, no UI. If Phase 0's repo exists, work in `src/shared/md-bridge/` and `fixtures/md-corpus/`; otherwise in a scratch package moved there afterward.

## Governs

- `../VISION.md` Clarification 1 (serialization pipeline, both gates, block-range patching, fallback rule, UTF-16 offset rule, line endings/BOM, frontmatter, opaque raw nodes)
- `../VISION.md` Clarification 7 ("One On-Disk Link Format": the bridge also extracts link positions for the Phase 2 reference index)

## Tasks

1. **Corpus.** `fixtures/md-corpus/` with one file per construct named in Clarification 1 (tables, nested and tight/loose lists, task lists, callouts, footnotes, raw HTML blocks, setext headings, reference links, frontmatter), plus: CRLF, BOM, non-ASCII text (CJK, emoji, em dashes), files written by GitHub, Obsidian, and an LLM agent, and `[[wikilinks]]`.
2. **Draft editor schema.** The smallest ProseMirror schema covering the Rich Note View node list in Clarification 1; unknown constructs map to an opaque raw node. Phase 4 starts from this schema.
3. **Bridge.** Parse → mdast → schema → mdast → `remark-stringify` with custom handlers for extended nodes. Frontmatter held aside byte-for-byte.
4. **Semantic gate.** Parse, round-trip through the schema, serialize, parse again; compare mdast ignoring `position`.
5. **Block-range patcher.** Per top-level block, keep its source range (UTF-16 string offsets). On save, untouched blocks emit original text, edited blocks re-serialize, ranges are recomputed after the save. Fallback rule per Clarification 1, including definitions that live in another block.
6. **Patch gate.** For every corpus file, programmatically edit each top-level block in turn and assert only that block's text changed (or, for fallback cases, only the smallest enclosing block, or a reported whole-file fallback).
7. **Link extraction.** From mdast, return every relative link and `[[wikilink]]` with its source range — the input Phase 2's reference index needs.
8. **Report.** `fixtures/md-corpus/REPORT.md`: pass/fail per file per gate, every fallback case hit, and library versions used.

## Done when

Both gates pass on every corpus file in CI, or `REPORT.md` documents which constructs fail and why, and the human decides how the plan changes before Phase 4 is expanded.
