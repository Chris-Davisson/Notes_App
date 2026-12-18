# Testing and releases

Notes App packages an Apple Silicon application and a Windows x64 installer and portable ZIP. The [workflow](../.github/workflows/ci.yml) runs checks, builds the artifacts and refreshes the rolling alpha. [Local commands](#local-verification) cover individual checks.

## Rolling alpha

The [CI workflow](../.github/workflows/ci.yml) checks pushes and pull requests on Linux. Only pushes to `main` in `Chris-Davisson/Notes_App` can refresh the existing [v0.0.1 release](https://github.com/Chris-Davisson/Notes_App/releases/tag/v0.0.1). The workflow uses the built-in GitHub token. Only the publish job needs `contents: write`.

1. Linux runs type checking, lint, documentation validation, Vitest, the release tests and the production build.
2. Apple Silicon uses the native binaries shipped with `@parcel/watcher` and `node-pty`. The packaged app tests exercise the watcher and terminal after the smoke, desktop and layout checks. CI then verifies the extracted ZIP signature. Windows builds the x64 installer and portable ZIP and launches the extracted app with `--smoke-test`. The extracted app also tests the archive and SQLite inspection worker, narrow windows, download links, HTML source editing and Markdown undo across files. The installer still needs manual testing.
3. After both jobs succeed, [the publisher](../scripts/rolling-alpha/publish.mjs) stages all three files and checks GitHub's SHA-256 digests against local hashes. It keeps the previous downloads under backup names during the swap, updates the current build link and moves the tag with a lease. The filenames and download links stay stable. Release highlights remain hand-written.
4. Main runs are serialized. Superseded builds skip publication or roll back if a newer push arrives during staging. A failed check leaves the release untouched. GitHub does not provide an atomic multi-file swap, so links can briefly be unavailable during publication.

The [publisher tests](../scripts/rolling-alpha/) run with `node --test scripts/rolling-alpha/*.test.mjs`. An interrupted publication can leave assets named `backup-` or `stage-`. The release tag and asset hashes identify the published build.

## Local verification

| Gate | Command | Verifies |
| :--- | :--- | :--- |
| Type check | `npm run typecheck` | Renderer and Node/Electron TypeScript configs |
| Lint | `npm run lint` | ESLint (including `eslint-rules/`) and Stylelint |
| Doc drift | `npm run docs:check` | Config keys, budget rows, block inventory, and doc paths |
| Unit & integration | `npm test` | Full Vitest suite (includes `docs:check` and markdown corpus gates) |
| Build & smoke | `npm run smoke` | Production build, preload bridge, IPC round trip, `@parcel/watcher` |
| Desktop E2E | `npm run test:desktop` | Core workflows, terminal helper, save failures, restart and draft recovery, renderer crash recovery |
| Layout | `npm run test:layout` | Workspace and Notebook shells, alignment, typography, narrow panes |
| Packaged Mac | `npm run test:packaged:mac` | Bundle signature, first-run defaults, hidden Self-Edit, archive and SQLite worker, watcher, terminal, Page edits and draft recovery |
| Performance budgets | `npm run bench` | All active gates in `config/budgets.json` against a fresh bench workspace |

---

## Test environments

- The [desktop harness](../scripts/desktop/isolated.cjs) assigns temporary user and session directories before loading main. It initializes a Power profile for tests that drive all controls.
- The [Mac package check](../scripts/desktop/packaged-mac.mjs) starts from an empty profile. It checks Calm in Notebook, the mode switch, hidden Nearby when off and Self-Edit availability. It then enables Power in Workspace for the remaining checks.
- The [crash test](../scripts/desktop/crash-recovery.mjs) forces renderer crashes in a disposable workspace, captures native dialogs and verifies automatic reload, the repeat-crash choices, clean quit and diagnostic entries.
- `npm run smoke` skips the profile lock. The ordinary desktop and layout suites use separate profiles. `NOTES_TEST_SCREENSHOTS` enables layout screenshots.
- [Benchmark results](../bench/README.md#recorded-run) are local measurements. The CI workflow does not run `npm run bench`.

## Recovery and diagnostics

| Condition | Behavior and verification |
| --- | --- |
| Second launch | Main restores and focuses the existing window for that profile. Saved window placement is checked in [window-state.test.ts](../src/main/window-state.test.ts). |
| Renderer crash | The first crash reloads the window. A repeat within `rendererReloadWindowMs` offers **Reload** or **Quit**. Unsaved edits can be lost. |
| Damaged profile data | A notice lists affected files and backup locations. [Registry tests](../src/main/access/access.test.ts) cover malformed entries, valid IDs and a failed backup. [Settings tests](../src/main/settings.test.ts) cover unreadable settings and preset migration. |
| Watcher failure | [Subscription tests](../src/main/watcher/supervise.test.ts) cover event processing errors, retry limits and shutdown. [Scanner tests](../src/main/workspace-scanner/workspace-scanner.test.ts) cover unreadable folders during recovery. |
| Search worker failure | [Recovery tests](../src/main/text-index/recovery.test.ts) cover worker exits, rebuilds, failed restarts, manual retry and pending requests on close. |
| Inspection timeout | [Queue tests](../src/main/write-path/inspect-queue.test.ts) check slot ownership until exit. [Limit tests](../src/main/write-path/inspect-limits.test.ts) check SQLite size and row boundaries, decompression, timeout and exit. |

Main records exceptions, rejections, process exits and recovery errors under `userData/logs/diagnostics.log`. The previous rotated file is `diagnostics.1.log`. [Architecture](../ARCHITECTURE.md#profile-data) lists the related profile files.

## Packages and updates

| Platform | Local output | Automated coverage |
| --- | --- | --- |
| macOS arm64 | `npm run package:mac` builds `release/mac-arm64/Notes App.app`. CI archives it with `ditto`. | The package check verifies the ad hoc signature before and after launch. CI also checks the extracted ZIP. The build is not Developer ID signed or notarized. |
| Windows x64 | `npm run package:win` produces an NSIS installer and portable ZIP in `release/windows-x64/`. | CI launches the extracted ZIP and exercises source views. Installer execution is a manual check. |

`npm run icon` generates `public/icon.png` from `public/icon.svg`. The source image is shared by the package builds.

**Settings → General → Check for updates** requests the published GitHub tag and compares it with the embedded commit. A local build can lack a commit ID. When the IDs differ or the local ID is missing, supported platforms show direct download links. **View downloads** opens the release page. The browser downloads the package for manual installation.

## Manual checks

The automated suites use temporary workspaces. Manual checks on a backed-up copy cover sleep and wake, large external file batches alongside unsaved edits, read-only and cloud-managed folders, real Office documents and PDFs, and repeated opening and closing of boards and live cards. Windows checks also cover installation, ConPTY, case-only renames and locked files.
