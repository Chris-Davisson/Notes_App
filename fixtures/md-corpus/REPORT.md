# Markdown round-trip and patch checks

`npm run corpus:report` runs the [Markdown checks](../../docs/VISION.md#clarification-1-text-and-document-editing) on the files in `fixtures/md-corpus/`. CI runs the same checks in [gates.test.ts](../../scripts/md-corpus/gates.test.ts).

**All files passed.**

## Per file

Each edit appends a word to the first text block or modifies the stored syntax tree of an opaque block. Blocks without editable content are skipped for this check. Separate checks delete each block and insert a paragraph after each block.

| File | Encoding | Blocks | Semantic gate | Untouched save = original bytes | Patch gate (patched/edits) | Max lines changed by one edit | Delete / insert | Links found |
| :--- | :--- | ---: | :--- | :--- | :--- | ---: | :--- | ---: |
| `bom.md` | LF + BOM | 4 | pass | pass | pass (4/4) | 2 | pass | 0 |
| `callouts.md` | LF | 10 | pass | pass | pass (10/10) | 2 | pass | 0 |
| `code-blocks.md` | LF | 8 | pass | pass | pass (8/8) | 2 | pass | 0 |
| `crlf.md` | CRLF | 7 | pass | pass | pass (7/7) | 6 | pass | 0 |
| `footnotes.md` | LF | 8 | pass | pass | pass (8/8) | 2 | pass | 1 |
| `frontmatter-toml.md` | LF | 2 | pass | pass | pass (2/2) | 2 | pass | 0 |
| `frontmatter-yaml.md` | LF | 2 | pass | pass | pass (2/2) | 2 | pass | 0 |
| `github-readme.md` | LF | 19 | pass | pass | pass (18/19, 1 skipped) | 2 | pass | 3 |
| `inline-formatting.md` | LF | 10 | pass ¹ | pass | pass (10/10) | 4 | pass | 7 |
| `lists-nested.md` | LF | 5 | pass | pass | pass (5/5) | 2 | pass | 0 |
| `lists-tight-loose.md` | LF | 13 | pass | pass | pass (13/13) | 2 | pass (3 widened) | 0 |
| `llm-agent.md` | LF | 12 | pass ¹ | pass | pass (11/12, 1 skipped) | 2 | pass | 1 |
| `non-ascii.md` | LF | 8 | pass | pass | pass (8/8) | 2 | pass | 2 |
| `obsidian-note.md` | LF | 12 | pass | pass | pass (12/12) | 2 | pass | 7 |
| `raw-html.md` | LF | 10 | pass | pass | pass (10/10) | 2 | pass | 0 |
| `reference-links.md` | LF | 11 | pass | pass | pass (11/11) | 2 | pass | 4 |
| `setext-headings.md` | LF | 11 | pass | pass | pass (10/11, 1 skipped) | 4 | pass | 0 |
| `tables.md` | LF | 10 | pass | pass | pass (10/10) | 8 | pass | 1 |
| `task-lists.md` | LF | 4 | pass | pass | pass (4/4) | 2 | pass (1 widened) | 1 |
| `wikilinks.md` | LF | 10 | pass | pass | pass (10/10) | 2 | pass | 18 |

¹ The comparison treats `_**a**_` and `**_a_**` as equivalent.

"Lines changed" counts removed plus added lines in the whole file, so a one-line edit is 2.

## Semantic gate failures

None.

## Wider patches, whole-file rewrites and failed checks

A widened patch includes a neighboring block. The detail column lists verification errors and reasons for whole-file rewrites.

| File | Operation | Outcome | Lines changed | Detail |
| :--- | :--- | :--- | ---: | :--- |
| `lists-tight-loose.md` | delete block 3 (paragraph) | widened | 8 | — |
| `lists-tight-loose.md` | delete block 5 (paragraph) | widened | 8 | — |
| `lists-tight-loose.md` | delete block 7 (paragraph) | widened | 7 | — |
| `task-lists.md` | delete block 2 (orderedList) | widened | 9 | — |

## Edits that changed more than one line

These edits removed and added more than two lines in total.

| File | Block | Lines changed |
| :--- | :--- | ---: |
| `crlf.md` | 3 (table) | 6 |
| `inline-formatting.md` | 7 (paragraph) | 4 |
| `setext-headings.md` | 0 (heading) | 4 |
| `setext-headings.md` | 1 (heading) | 4 |
| `setext-headings.md` | 2 (heading) | 4 |
| `tables.md` | 2 (table) | 8 |

## Library versions

| Package | Version |
| :--- | :--- |
| `unified` | 11.0.5 |
| `remark-parse` | 11.0.0 |
| `remark-stringify` | 11.0.0 |
| `remark-gfm` | 4.0.1 |
| `remark-frontmatter` | 5.0.0 |
| `mdast-util-to-markdown` | 2.2.4 |
| `prosemirror-model` | 1.25.13 |
| Node | v22.23.5 |

## Notes

<!-- notes:start -->
### What the checks compare

The semantic check compares the parsed Markdown before and after serialization. It ignores source positions and the order of inline marks that cover exactly the same text. The untouched-save check compares bytes, including line endings and the byte-order mark.

The patcher can replace individual list items and unpadded table rows. It reparses the result and compares it with a full serialization. If the block alone fails verification, the patch can include adjacent blocks. A whole-file rewrite is reported separately. Reference links and footnotes can resolve to definitions in other blocks.

### Reading the line counts

An edit inside one block can affect several lines. A padded table can change column widths, a Setext heading can change underline length and a paragraph with mixed hard breaks can adopt one break style.

### Format coverage

The [Markdown bridge](../../src/shared/md-bridge/BLOCK.md) stores frontmatter separately. Adjacent identical links and nested emphasis of the same type can appear as opaque inline nodes. A matching reference definition can make `[[x]]` a reference link. Link extraction skips attributes inside raw HTML. The corpus covers Markdown files. Separate tests cover plain text.

<!-- notes:end -->
