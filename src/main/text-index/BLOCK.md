# text-index

> **Process:** main (a worker thread).

## Purpose

In-memory full-text BM25 index powering workspace search off the main thread (`docs/VISION.md` Clarification 4).

## Contract

[`src/contracts/text-index.ts`](../../contracts/text-index.ts) (`search:query`, `search:snippets`, `search:ready`).

## Behavior

- **Where it runs.** `worker.ts` bundles to `dist-electron/text-index-worker.cjs` (unpacked from asar); `index.ts` starts it through `workerChannel` on the main side. `worker-core.ts` owns the index, file reads, and tokenization; tests call it directly without a thread. Messages execute in arrival order so a search sees every prior update.
- **Feeding.** A `workspace-scanner` consumer passes each text file read during startup (`set`); on completion, `ready` marks `text-index:ready` in main and emits `search:ready`. `applyChanges` forwards watcher changes, `write-path` mutations, and reconcile misses; the worker re-reads changed files itself, walks newly created folders, and drops deleted subtrees. Files over `textSizeLimitBytes`, binaries, ignored paths, and temp files are skipped.
- **Failure.** If the worker errors or exits, waiting requests answer at once (searches as still indexing) and a fresh worker rebuilds by walking the workspace, up to `indexRestartLimit` times with `indexRestartBackoffMs` doubling. After that, searches answer `unavailable`, main emits `search:failed`, and the search view offers Retry (`search:retry`, a fresh allowance). Each failure goes to the diagnostics log.
- **What is indexed** (`extract.ts`). Text files whole (including `.md`, `.txt`, `.kanban`, and code); for `.canvas` and `.page`, text-node text, file paths, link URLs, group and edge labels; for `.html` and `.htm`, visible text with entities decoded.
- **The engine** (`engine.ts`). Hand-written inverted index (term → postings sorted by document id) with lower-casing and NFD accent folding (`query.ts`). The worker counts one token at a time and copies each new dictionary term so it can release the note. Runs over 64 characters are skipped. BM25 (k1 1.2, b 0.75) over body words, with path words weighted 3×. All query terms must match (AND). The trailing word while typing also matches as a prefix (up to 64 expansions including an exact match, best score per file). `in:` filters by folder.
- **Phrases and snippets.** Quoted phrases initially check up to 400 candidates or the requested hit count. Partial results support a full check with cancellation when a newer search arrives. Snippets prioritize complete phrases and carry the matching node or edge id for spatial files. Snippets return up to three lines (≤ 200 chars each) per file with match ranges mapped back through folding.
- **Agent searches** filter to supported document paths before limiting results. They neither cancel nor get cancelled by interactive queries. Directory walks and rereads skip symbolic links.
- **Case.** Paths compare case-insensitively on Windows and default macOS volumes.

## Dependencies

workspace-scanner, watcher and write-path (through `src/main/workspace.ts`), `src/shared/ignore`, `src/shared/text-codec`, config

## Budget rows owned

`indexOnOpen`, `searchFirstResults`, `keystrokeToPaint` (never blocked by indexing) — values in `config/budgets.json`.

## Tests

`text-index.test.ts`: folding, words, query parsing, ranking, AND, prefixes, phrases, `in:`, board and HTML text extraction, snippets and highlight ranges, incremental updates, and a 300-operation random-edit drift test compared term-for-term against a cold rebuild.
