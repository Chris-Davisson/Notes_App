# Future features

- [ ] **Siri AI and Shortcuts on macOS** — Let users create, find, rename, move and append text to Markdown notes by voice. For example, “Add milk to my grocery list.”
  - Use a Swift App Intents extension with [Apple’s Notes schemas](https://developer.apple.com/documentation/appintents/app-schema-domain-notes). Route edits through Electron’s existing write path to preserve history and handle unsaved changes.
  - Make Spotlight indexing of note content opt-in.
  - Explore Notebook Pages, Kanban tasks and Canvas actions as follow-ups.

## AI agent support

- [x] Offer a workspace guide in Settings. Identify Notes App, describe how to discover files and create a Page, and preserve existing agent instructions.
- [x] Offer a local, opt-in MCP connection to the running workspace. Keep access to saved documents separate from unsaved editor content and require explicit permission for creation.
- [x] Keep the initial MCP tool list small. Discover workflows and schemas on demand, outline documents, preview notes, wiki indexes and wiki articles, edit saved notes and boards, and add linked tasks. See the [client examples](README.md#how-discovery-works).
- [ ] Follow up with an installable skill and shared actions for Shortcuts and agents. Keep direct file access usable independently.

## Tried and dropped: Rust

Several pieces were rewritten in Rust and tested against the TypeScript versions. Results matched, but the small gains in some tests did not justify switching. In the [search term-counting benchmark](scripts/bench/term-counts.ts), the original macOS arm64 run measured median times of 0.013 ms in TypeScript and 0.095 ms in a persistent Rust worker for one note. For a generated 5 MB workspace, the medians were 52 ms and 56 ms respectively. Rust counted the batch faster, but transferring the results and rebuilding JavaScript maps cost more than it saved.

Don't try again unless a real workspace is measurably slow end to end and profiling shows the time goes to computation rather than disk, IPC or rendering. The [pilot](native/term-counts) stays for reference. Run `npm run test:rust` with Cargo or `npm run bench:rust` with an existing release binary. The app build needs no Rust toolchain.
