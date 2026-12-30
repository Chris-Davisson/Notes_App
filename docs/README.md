# Notes App documentation

| Topic | Reference |
| --- | --- |
| First launch, notes, sharing and commands | [User guide](../README.md) |
| Proposed workflows for research, writing, tasks and capture | [Product roadmap](product-roadmap.md) |
| Reader, Wiki, Docs and Print | [Formatted views](note-templates.md) |
| Software notes, code tabs and API references | [Formatting guide](note-templates.md#writing-software-documentation) and [starter note](software-note.md) |
| Processes, startup, file access, view routing and builds | [Architecture](../ARCHITECTURE.md) |
| Behavior settings, active performance limits and all source blocks | [Configuration and block reference](VISION.md) |
| Local checks, CI jobs, packaging and downloads | [Testing and releases](RELEASE.md) |
| Test workspace, measurements and results | [Benchmarks](../bench/README.md) |
| Agent integrations and the optional Rust benchmark | [Integration status](../FUTURE_FEATURES.md) |

## Source references

[Contracts](../src/contracts/) define shared types and events. The [IPC allowlists](../src/contracts/ipc.ts) specify which calls, messages and events the preload bridge exposes. Each entry in the [block inventory](VISION.md#block-inventory) links to the block's responsibilities, contracts, dependencies, benchmarks and tests.

[Behavior](../config/behavior.json), [theme tokens](../config/tokens.json) and [performance limits](../config/budgets.json) are validated by the [configuration schema](../src/shared/config/schema.ts). The [view rules](../src/shared/file-kind/views.ts) map extensions to default and available views. [Renderer rules](../src/renderer/view-renderers/rules.ts) account for the current view and note contents.

## What the documentation check covers

`npm run docs:check` compares behavior keys, budget row names and block names across the configuration, schema, reference tables and source directories. It also checks local links, recognized repository paths and references to configuration keys. The [checker](../scripts/docs-check/check.ts) runs in Vitest and CI. It does not compare numeric values, validate heading anchors or verify descriptions of runtime behavior.
