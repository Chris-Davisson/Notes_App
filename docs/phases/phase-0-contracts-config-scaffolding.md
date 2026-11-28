# Phase 0 — Repo, Contracts & Config Scaffolding

> **Status: DONE.** Task list and progress below. See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

Stand up the new repository and the skeleton the Building Blocks philosophy requires (`../VISION.md` §1, "Design Philosophy"; §5), so Phase 1 starts against real contracts, config, lint, and a working bench runner. The app opens an empty, hardened window and does nothing else.

## Depends on

Nothing. Spike S runs in parallel.

## Tasks

1. **Repo and build.** Initialize the repo at the Notes App root with the `../VISION.md` §5 directory layout. Copy and adapt the build setup listed for Phase 0 in `../VISION.md` §2 from `graph_app`; rename the package; drop dependencies Phase 0 does not use. Use the current stable Electron, Vite, and TypeScript at scaffold time. `npm run dev`, `npm run build`, `npm test`, `npm run lint`, `npm run typecheck` all work. `.gitignore` covers `bench/` except `bench/README.md`.
2. **Security baseline.** Port the window hardening listed in `../VISION.md` §2 into `src/main/`. App CSP per `../VISION.md` §5 process rule 1. The single `registerSchemesAsPrivileged` call site exists (process rule 6) with no schemes registered yet. The preload exposes only channels declared in `src/contracts/` and has no logic.
3. **Packaging and native modules.** Add the packager (electron-builder unless it blocks something) and `@parcel/watcher`. A packaged Windows build starts and loads `@parcel/watcher` from the packaged app. This de-risks Phase 1's watcher before Phase 1 starts.
4. **Config.** `config/tokens.json`, `config/behavior.json`, `config/budgets.json`. Behavior keys and values from `../VISION.md` §1 "Initial Config Values"; budget rows from the Performance Budget table; tokens seeded as `../VISION.md` §1 describes. One typed accessor in `src/shared/config/` validates all three files against a schema at startup and fails loudly on a missing or mistyped key. A build step compiles tokens to CSS custom properties.
5. **Lint.** ESLint and Stylelint rules exactly as `../VISION.md` §1 defines them, scoped to `src/`, with the stated exemptions.
6. **Contracts for Phase 1 blocks only.** In `src/contracts/`: the canonical workspace path type (`../VISION.md` Clarification 4, "Canonical paths") and its normalizer; file stat and change-event types; and the typed API, events, and IPC channels for every block the `../VISION.md` §5 inventory assigns to Phase 1 or 1b. No contracts for later phases.
7. **BLOCK.md inventory.** One `BLOCK.md` per block in the `../VISION.md` §5 inventory, in its source folder: purpose, owning phase, contract link (or "lands in Phase N"), dependencies, owned budget rows by name, planned tests. Later-phase skeletons are marked draft.
8. **`ARCHITECTURE.md`.** Created from `../VISION.md` §5 at the repo root.
9. **Bench generator.** `scripts/generate-bench.ts` builds `bench/` per `../VISION.md` §1 "Bench Workspace", from a fixed seed.
10. **Bench runner.** `npm run bench` launches the built app against `bench/` through Playwright's Electron support, runs every registered probe, compares results with `config/budgets.json`, and prints pass/fail per row. Rows with no probe report "not yet measured". Phase 0 ships the runner and the `idleCpu` probe; each later phase adds probes for the rows it owns. `bench/README.md` records the reference machine.
11. **CI.** Typecheck, lint, and tests on every push. Bench does not run in CI.

## Performance budget rows owned

`idleCpu` (probe only; the empty window is the first measurement).

## Tests

- The config accessor returns every key with its declared type and rejects a missing or mistyped key.
- The token build turns a token into the expected CSS custom property.
- Lint rejects a planted pixel length, hex color, and timer delay literal in `src/`, and accepts each in a test file and in `scripts/`.
- The path normalizer: backslashes, `./`, `..` inside the root, NFC normalization, case folding for keys on case-insensitive file systems, rejection of paths escaping the root.
- `bench/` generation is deterministic (two runs → identical tree and hashes) and hits every count in the Bench Workspace table.

## Done when

All tasks land, CI is green, a packaged Windows build starts and loads `@parcel/watcher`, `npm run bench` reports `idleCpu` passing and every other row "not yet measured", and every `BLOCK.md` skeleton exists.

## Progress

| Task | State |
| :--- | :--- |
| 1 Repo and build | Done |
| 2 Security baseline | Done |
| 3 Packaging and native modules | Done: packaged Windows build passes `--smoke-test` (page, preload bridge, IPC round trip, `@parcel/watcher`) |
| 4 Config | Done |
| 5 Lint | Done |
| 6 Contracts for Phase 1 blocks | Done |
| 7 BLOCK.md inventory | Done (27 blocks) |
| 8 `ARCHITECTURE.md` | Done |
| 9 Bench generator | Done |
| 10 Bench runner | Done; `idleCpu` passes on the reference machine recorded in `bench/README.md` |
| 11 CI | Done (`.github/workflows/ci.yml`) |
