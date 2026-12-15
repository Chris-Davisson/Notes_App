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
