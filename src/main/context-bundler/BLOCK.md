# context-bundler

> **Process:** main.

## Purpose

Copy Context Bundle: builds one structured Markdown document for an LLM from a file (with 1-hop neighbors), a folder, or selected board cards (`docs/VISION.md` Clarification 5).

## Contract

[`src/contracts/context-bundler.ts`](../../contracts/context-bundler.ts) (`bundle:build`, `bundle:copy`).

## Behavior

- **Scope.** A file: it, plus files it links to and files that link to it (`reference-index`, resolved links only). A board selection: the selected file cards are starting files, text cards are included as cards, every edge with an end in the selection is a relationship and the file at its other end a neighbor, plus links one step out from the selected files. A folder: every file under it, no neighbors. Files that are not text or cannot be read are named in the header.
- **Size.** `bundleMaxBytes`. Starting files and cards stay whole. If neighbors do not fit in what is left, they share it as excerpts of at least 1,000 bytes, cut at a line end and marked `[…cut]`; those beyond that are named as left out.
- **Unsaved text.** The request carries the text of buffers with unsaved edits; it is used in place of the file on disk and marked.
- **Format.** A header (workspace, time, scope, counts, left out, unsaved), `## Relationships` (`A → B (via)`), `## Text cards` in `<card>` blocks, `## Files` in `<file path role [cut] [unsaved]>` blocks. The token estimate is characters ÷ 4.
- `bundle:copy` writes the system clipboard from main; the renderer's clipboard requires page focus.

## Dependencies

reference-index (incoming, outgoing, board neighbors), workspace-scanner (the file list), write-path reads, config

## Budget rows owned

none

## Tests

`context-bundler.test.ts`: a file with its neighbors and relationships; a board selection with edges, text cards and one step out; a folder; the cap cutting and leaving out neighbors; unsaved text used and marked.
