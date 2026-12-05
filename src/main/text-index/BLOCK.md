# text-index

> **Owning phase: Phase 6.** Process: main (a worker thread).

## Purpose

The in-memory full-text index behind workspace search (`docs/phases/phase-6-graph-search-llm-context.md` decisions 1–5, 14).

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`).

## Behavior

- **Where it runs.** `worker.ts` is bundled to `dist-electron/text-index-worker.cjs` and unpacked from the asar; `index.ts` starts it through `workerChannel` and is the main side. `worker-core.ts` holds the index and does every file read and tokenization; tests call it without a thread. Messages run one at a time in arrival order, so a search sees every change sent before it.
- **Feeding.** A `workspace-scanner` consumer passes each text file the open-time pass reads (`set`); after the pass, `ready` marks `text-index:ready` in main and emits `search:ready`. `applyChanges` forwards watcher changes, write-path mutations and reconcile misses; the worker re-reads those files itself, walks folders that appear and drops everything under one that goes. Files over `textSizeLimitBytes`, binary files, ignored paths and write-path temp files are left out.
- **What is indexed** (`extract.ts`). Text files whole; for `.canvas`, text-node text, file paths, link URLs, group and edge labels; for `.html` and `.htm`, the visible text with entities decoded.
- **The engine** (`engine.ts`). Term to postings sorted by path key; words are lower-cased, and NFD-stripped of marks when non-ASCII (`query.ts`); runs over 64 characters are skipped. BM25 (k1 1.2, b 0.75) over body words, with path words counted three times. A query's terms must all match (AND); the last word while still typed is a prefix, expanded over the sorted term list (at most 64 terms, the best score per file); `in:` filters by folder. Not MiniSearch: 27 s against 6 s for `bench/` on the VM, and features the app does not use (decision 2).
- **Phrases and snippets.** Quoted phrases are checked against the text of the best 400 candidates, read from disk. Snippets are up to three lines of up to 200 characters per file, with match ranges mapped back through folding; a prefix match is highlighted to the end of its word.
- **Case.** Paths compare case-insensitively on case-insensitive volumes, as the scanner does.

## Dependencies

workspace-scanner, watcher and write-path (through `src/main/workspace.ts`), `src/shared/ignore`, `src/shared/text-codec`, config

## Budget rows owned

`indexOnOpen`, `searchFirstResults`, `keystrokeToPaint` (never blocked by indexing) — values in `config/budgets.json`.

## Tests

`text-index.test.ts`: folding, words and query parsing; ranking, AND, prefixes, phrases and `in:`; searchable text of boards and HTML; snippets and their ranges; the worker core following creates, edits, moves and deletes on disk; and the drift test: 300 random edits, creates, moves and deletes, then the incremental index compared term for term with a cold rebuild.
