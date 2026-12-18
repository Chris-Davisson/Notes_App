# Integration status

## Workspace tools

| Integration | Current behavior |
| --- | --- |
| Workspace guide | Settings → General → AI agents creates `AGENTS.md` or copies the guide to the clipboard. Existing files are preserved. |
| Local MCP | A client connects to the open workspace through a Node helper. Access starts read-only. Additional permissions cover creating Pages or editing documents and linked tasks. |
| Direct file access | External editors and agents with filesystem access can edit workspace files independently of MCP. |
| Siri, Shortcuts and Spotlight | The app includes no App Intents extension, voice actions or Spotlight content indexer. |
| Agent skill | The app provides the guide and MCP configuration. It does not install a client skill. |

The [client examples](README.md#how-discovery-works) show the discovery, read and write calls. [Agent support](src/main/agent-support/BLOCK.md) lists session permissions and write checks.

## Rust term-counting benchmark

The [Rust implementation](native/term-counts) runs separately from the app. The [search worker](src/main/text-index/BLOCK.md) uses TypeScript. Building and running Notes App requires no Rust toolchain.

`npm run test:rust` runs the Cargo tests, builds the release executable and runs the [comparison](scripts/bench/term-counts.ts). `npm run bench:rust` uses an existing executable. The comparison checks term counts and times one-shot and persistent workers.

| Input | TypeScript median | Persistent Rust worker median |
| --- | ---: | ---: |
| One note | 0.013 ms | 0.095 ms |
| Generated 5 MB workspace | 52 ms | 56 ms |

These measurements are from the original macOS arm64 run. They include transfers and reconstruction of JavaScript maps.
