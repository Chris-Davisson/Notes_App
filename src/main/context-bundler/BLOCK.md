# context-bundler

> **Process:** main.

## Purpose

Builds a Markdown preview from notes, a folder or selected board cards. Copying the preview to the clipboard is a separate action.

## Contract

[`src/contracts/context-bundler.ts`](../../contracts/context-bundler.ts) (`bundle:build`, `bundle:copy`). The build handler checks the supplied workspace session.

## Behavior

- **Scope.** A file includes its resolved incoming and outgoing links one step away. A board selection includes selected file cards, text cards and their Markdown links, and edges touching a selection. A folder includes its files without expanding links.
- **Selection.** An `exclude` path removes that file from reads, generated lists and relationships. The included source text stays literal, so it can still mention an omitted file. Setting `includeNeighbours` to false keeps explicitly selected files, cards and edges between selected cards.
- **Unsaved text.** `sources.ts` overlays the submitted buffers on the saved reference index for the lifetime of one preview. An edited source replaces its previous outgoing links and any matching incoming references, even when all its links were removed. A board or page contributes file nodes and Markdown text links. Ambiguous wikilinks stay unresolved.
- **Agent access.** MCP supplies an optional path filter for reads and relationships. Link disambiguation still uses the full catalog.
- **Size.** The UTF-8 byte count includes the full header, relationships, excerpts and markers. Starting files and selected cards stay whole. Linked files share the remaining `bundleMaxBytes` budget, with excerpts cut on character boundaries and marked `[…cut]`. `leftOut` lists files omitted for size, `skipped` lists unavailable or non-text files, and `overBudget` warns when the output still exceeds the budget.
- **Format.** The header identifies scope, omissions and unsaved edits. Relationships, text cards and file bodies follow. The token estimate is characters divided by four.
- **Task preview.** `src/shared/kanban-format/task-bundle.ts` builds a separate preview directly from a captured excerpt and linked task. It performs no workspace reads or link expansion. Either excerpt can be excluded.
- `bundle:copy` writes the preview text to the system clipboard from main.

## Dependencies

reference-index, workspace-scanner, write-path, shared reference scanners and resolvers, canvas-format, config

## Budget rows owned

none

## Tests

`context-bundler.test.ts` covers saved and unsaved links, ambiguity, exclusions, selected cards and board edges, literal text, unreadable files, UTF-8 excerpt boundaries, and whole-document budget warnings. `src/shared/kanban-format/task-bundle.test.ts` covers deterministic task previews and exclusions.
