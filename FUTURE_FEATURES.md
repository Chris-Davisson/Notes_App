# Future Features & Performance Roadmap

## Planned performance, memory & architecture work

1. **Consolidate Code/Text view onto CodeMirror 6 (retire Monaco)**
   - Monaco currently ships a ~3.2 MB minified chunk (plus `monaco-vim`) solely for syntax highlighting, board code-card colorizing, and the History diff editor — with no language servers enabled.
   - Replace `CodeView` with CodeMirror 6 (expanding the existing `src/renderer/code-view/SourceFallback.tsx` path with lazy `@codemirror/lang-*` packs and `@codemirror/legacy-modes` for long-tail grammars), replace `colorizeLines` with `@lezer/highlight`, and swap `HistoryView`'s diff view to `@codemirror/merge`.
   - Expected wins: >3 MB smaller bundle, eliminates the 40–80 MB V8 heap spike on first code/text file open, drops `enterCardMonaco` latency to CodeMirror speeds, and unifies theming, Vim mode, scrollbars, and undo across Markdown and Code.
2. **Keep ProseMirror strictly lazy-loaded for `.docx` / `.rtf`**
   - `RichNoteView` is already code-split behind `React.lazy`, so ProseMirror is not loaded for ordinary Markdown notes.
   - Remove the leftover `rich-editor/worker-client` pre-warming from `preloadView('page')` in `src/renderer/view-renderers/ViewRenderer.tsx` so opening Notebook `.page` files never boots `md.worker.ts` unless a `.docx`/`.rtf` Rich view is actually opened.
3. **Persist search and backlink indexes in `node:sqlite` (FTS5)**
   - Store `(path, mtimeMs, size)`, FTS5 full-text postings, and `reference-index` links in a per-workspace SQLite cache under app data using Node's built-in `node:sqlite`.
   - On workspace open, stat files and re-index only changed paths instead of re-reading and re-tokenizing the entire workspace into JS memory.
   - Expected wins: near-instant warm search and backlinks on large workspaces, lower search-worker RAM, and native C FTS5 performance with zero extra native toolchain or IPC map-marshaling overhead.
4. **Hybrid `<canvas>` 2D LOD for `.canvas` boards**
   - Render the grid, connectors/edges, group frames, and zoomed-out card placeholders on a single `<canvas>` 2D layer, mounting real DOM cards only for viewport-visible cards at readable zoom (and mounting live editors only on the entered card).
   - Expected wins: sharp drop in Chromium compositor memory under the 1,000-card `boardMemory` budget and smoother high-refresh pan/zoom.
5. **Worker lifecycle hygiene & renderer snappiness**
   - Avoid spawning `src/renderer/view-renderers/token-count.worker.ts` (`gpt-tokenizer` `o200k_base` table) when token counts are hidden (such as Calm mode), and terminate idle heavy workers after inactivity so V8 returns memory to the OS.
   - Add a small LRU cache (5–8 tabs) for CodeMirror `EditorState` instances (building on `src/renderer/buffer-store/editor-history.ts`) so switching tabs is instantaneous and keeps scroll, folds, and selections without holding every open tab in memory.
   - Lazy-load non-startup dialogs and secondary shell surfaces (`BundlePrompt`, `TaskPrompt`, `MovePrompt`, `Nearby`, sync/recovery UI) out of the initial renderer chunk to trim cold-start parse time.

---

## Considered & ruled out (past experiments and why)

### Rust rewrite of indexing / text processing

The [Rust implementation](native/term-counts) runs separately from the app. The [search worker](src/main/text-index/BLOCK.md) stays in TypeScript. Building and running Notes App requires no Rust toolchain.

`npm run test:rust` runs the Cargo tests, builds the release executable and runs the [comparison](scripts/bench/term-counts.ts). `npm run bench:rust` uses an existing executable. The comparison checks term counts and times one-shot and persistent workers.

| Input | TypeScript median | Persistent Rust worker median |
| --- | ---: | ---: |
| One note | 0.013 ms | 0.095 ms |
| Generated 5 MB workspace | 52 ms | 56 ms |

These measurements are from the original macOS arm64 run. They include transfers and reconstruction of JavaScript maps. **Why we didn't ship it:** V8 JIT on tight JS loops is already fast enough that process startup, IPC framing, and rebuilding JS data structures across the boundary erased any Rust speedup — while adding a Rust build/packaging toolchain. Using Node's built-in `node:sqlite` FTS5 (item 3 above) gives C-speed indexing without that boundary tax.

### Rolling a custom text renderer

Writing a custom `<canvas>` or GPU text editor was ruled out. Native OS text input (CJK/accent IME composition, macOS press-and-hold dead keys, BiDi/RTL, grapheme clusters, font fallback, ligatures, screen readers/VoiceOver, and native spellcheck/dictation) is a multi-year problem. CodeMirror 6 already provides a virtualized viewport, sub-frame keystroke latency, and clean integration in `src/renderer/markdown-view/` — it does not need to be rewritten.

### Replacing Electron with OS WebViews (Tauri / WKWebView / WebView2)

Moving off Electron would cut baseline idle RAM and installer size, but is deferred because the app leans heavily on Chromium- and Electron-specific primitives: `canvas-file://` HTTP Range streaming, `workspace-web://` sandboxed iframes with `will-frame-navigate` and custom CSP, Chromium's built-in PDF viewer with reading-place queries, `node:sqlite`, `node-pty`, and `@parcel/watcher`. Supporting WebKit/Safari quirks for those while still bundling a backend runtime is a high migration tax compared to the in-app wins above.

---

## Integration status

### Workspace tools

| Integration | Current behavior |
| --- | --- |
| Workspace guide | Settings → General → AI agents creates `AGENTS.md` or copies the guide to the clipboard. Existing files are preserved. |
| Local MCP | A client connects to the open workspace through a Node helper. Access starts read-only. Additional permissions cover creating Pages or editing documents and linked tasks. |
| Direct file access | External editors and agents with filesystem access can edit workspace files independently of MCP. |
| Siri, Shortcuts and Spotlight | The app includes no App Intents extension, voice actions or Spotlight content indexer. |
| Agent skill | The app provides the guide and MCP configuration. It does not install a client skill. |

The [client examples](README.md#how-discovery-works) show the discovery, read and write calls. [Agent support](src/main/agent-support/BLOCK.md) lists session permissions and write checks.
