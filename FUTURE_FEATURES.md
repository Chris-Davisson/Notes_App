# Future features

- [ ] **Siri AI and Shortcuts on macOS** — Let users create, find, rename, move and append text to Markdown notes by voice. For example, “Add milk to my grocery list.”
  - Use a Swift App Intents extension with [Apple’s Notes schemas](https://developer.apple.com/documentation/appintents/app-schema-domain-notes). Route edits through Electron’s existing write path to preserve history and handle unsaved changes.
  - Make Spotlight indexing of note content opt-in.
  - Explore Notebook Pages, Kanban tasks and Canvas actions as follow-ups.

- [ ] **Faster search and indexing in large workspaces** — Move selected components to Rust one at a time while keeping the existing Electron interface usable.
  - Start with full-text search. Capture expected results in shared test fixtures and benchmark indexing time, query latency and memory use on the same workspaces.
  - Build the Rust search engine independently of Electron. Run the same tests against TypeScript and Rust, investigate differences and switch only if behavior matches and benchmarks show a worthwhile gain.
  - Evaluate backlink indexing, workspace scanning and AI context assembly next. Defer history and file writes until tests on isolated workspace copies verify conflict handling, recovery and data integrity.
  - Keep a native Rust interface as a separate experiment. Prototype text editing, local HTML tools and live website cards on a zoomable canvas before deciding whether to replace Electron.

## AI agent support

- [x] Offer a workspace guide in Settings. Identify Notes App, describe how to discover files and create a Page, and preserve existing agent instructions.
- [x] Offer a local, opt-in MCP connection to the running workspace. Keep access to saved documents separate from unsaved editor content and require explicit permission for creation.
- [x] Keep the initial MCP tool list small. Discover workflows and schemas on demand, outline documents, preview notes, wiki indexes and wiki articles, edit saved notes and boards, and add linked tasks. See the [client examples](README.md#how-discovery-works).
- [ ] Follow up with an installable skill and shared actions for Shortcuts and agents. Keep direct file access usable independently.

## Precompiled Rust migration plan

1. **Prove one function in isolation.** Start with `termCounts` in `src/main/text-index/query.ts`. Feed UTF-8 text to a release binary over stdin. Return token frequencies and length. Use existing Unicode and serialization libraries. No workspace access, index replacement or production dependency on Cargo.
2. **Check equivalence before speed.** Run shared expected fixtures and deterministic differential tests against TypeScript. Include accent folding, non-Latin scripts, repeated words, identifiers, numbers, combining marks and the 64 UTF-16 code-unit cutoff. Record toolchain versions, discrepancies and release measurements. Use the measurements to decide whether further integration is worthwhile.
3. **Measure the cost of integration.** Compare the same batches in both implementations, separating compute time from process startup and serialization. If promising, test a long-lived worker or Node-API module on the existing scanner stream. Avoid spawning a process per file. Preserve ordering and keep the TypeScript worker as the fallback.
4. **Evaluate full search separately.** Compare established engines such as Tantivy with the existing BM25 behavior before building more. Require matching ordered results, prefix limits, path weighting, phrases, folder filters, snippet offsets, spatial IDs and incremental updates. Measure cold indexing, warm query p50/p95, peak memory and UI responsiveness on identical disposable workspaces. Require repeatable end-to-end improvement before switching.
5. **Ship only verified targets.** Build locked release artifacts on native CI runners for macOS arm64 and Windows x64. Check licenses and hashes, package outside ASAR, sign with the app and smoke-test on clean machines without Rust. Version the protocol. On a missing, incompatible or failed helper, rebuild from the scanner using TypeScript. Keep a switch for rollback.
6. **Re-profile before choosing another component.** Candidates include reference extraction, directory traversal and context assembly. Keep Electron, the editor, History and the write path in place. Each new candidate needs its own correctness tests and measured benefit.

### First pilot result

The [release binary source](native/term-counts/src/main.rs) uses `regex`, `unicode-normalization` and `serde_json`. Run `npm run test:rust` with Cargo installed to build and compare it with the production TypeScript function. Use `npm run bench:rust` to repeat the [comparison](scripts/bench/term-counts.ts) with an existing local release binary. The regular app build needs no Rust toolchain.

On macOS arm64 with Rust 1.100.1 and Node 22.23.5, all 1,176 fixture, boundary, corpus and deterministic generated cases matched. Each workload had one warm-up and five timed runs. The batch repeats the repository Markdown fixtures. Each Rust invocation starts a fresh process and initializes its regexes.

| Median | One note (1,111 bytes) | Batch (4,202,016 bytes) |
| --- | ---: | ---: |
| TypeScript counting | 0.020 ms | 115.620 ms |
| Rust counting | 0.411 ms | 61.571 ms |
| Rust including process launch and JSON exchange | 2.193 ms | 100.150 ms |

The first pilot suggested a batch gain. It ended at JSON decoding and omitted the cost of converting the result back into the JavaScript maps used by search.

### Persistent worker result

The same release binary accepts `--worker`. It announces protocol version 1, reads one JSON array of strings per line and flushes one response in order. It reuses the compiled regular expressions, keeps no document state and exits on EOF. The Rust tests cover malformed input recovery. Both modes matched TypeScript on all 1,176 cases, and the same worker handled 100 successive note edits correctly.

Run `npm run test:rust` to reproduce the checks and timings or `npm run bench:rust` to reuse a built binary. The [harness](scripts/bench/term-counts.ts) rotates the three implementations after three warm-ups and checks each result outside the timer. Times include converting Rust’s response to the same maps as TypeScript. The last column isolates counting inside the worker. The worker handshake took 246 ms on this run and is excluded from steady-state timings. This single startup observation varied between runs.

| Workload on macOS arm64, Rust 1.100.1, Node 22.23.5 | Samples | TypeScript median / p95 ms | Fresh Rust median / p95 ms | Persistent Rust median / p95 ms | Worker counting median / p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| One note, 1,111 bytes | 99 | 0.013 / 0.018 | 1.847 / 2.080 | 0.095 / 0.126 | 0.021 / 0.025 |
| 16 small notes, 67,815 bytes | 51 | 0.631 / 0.681 | 2.785 / 3.188 | 0.917 / 1.166 | 0.496 / 0.561 |
| 259 repeated corpus documents, 4,202,016 bytes | 21 | 112.481 / 113.620 | 123.923 / 133.827 | 113.535 / 117.541 | 60.123 / 60.955 |
| 256 generated mixed-size notes, 5,183,062 bytes | 21 | 51.662 / 52.193 | 58.023 / 59.225 | 55.979 / 58.360 | 36.159 / 36.319 |

**Keep TypeScript in production.** Reusing a process cut single-note Rust latency substantially. For the mixed workspace, counting took about 36 ms and moving the results across the process boundary and rebuilding maps added about 20 ms. None of the measured workloads showed an end-to-end win over TypeScript. The app build stays independent of Rust.

The next experiment should keep the term maps in the worker and return small query results. First compare rankings and update behavior on shared fixtures. Then measure cold indexing, incremental updates, query latency and peak memory on disposable workspaces. These timings cover term counts only.
