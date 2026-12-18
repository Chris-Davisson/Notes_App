# Notes App — Testing & Release Process

Prescriptive verification gates for taking **Notes App** from a green local build to **test-worthy** (daily dogfooding and early testers) and then to **release-worthy** (signed public distribution).

For current system architecture and runtime conventions, see [`ARCHITECTURE.md`](../ARCHITECTURE.md). For design principles and non-goals, see [`VISION.md`](VISION.md).

---

## Rolling alpha

The [CI workflow](../.github/workflows/ci.yml) checks pushes and pull requests on Linux. Only pushes to `main` in `Chris-Davisson/Notes_App` can refresh the existing [v0.0.1 release](https://github.com/Chris-Davisson/Notes_App/releases/tag/v0.0.1). Keep that release editable and its tag movable. The workflow uses the built-in GitHub token. Only the publish job needs `contents: write`.

1. Linux runs type checking, lint, documentation validation, Vitest, the release tests and the production build.
2. Apple Silicon uses the native binaries shipped with `@parcel/watcher` and `node-pty`. The packaged app tests exercise the watcher and terminal after the smoke, desktop and layout checks. CI then verifies the extracted ZIP signature. Windows builds the x64 installer and portable ZIP and launches the extracted app with `--smoke-test`. The extracted app also tests narrow windows, download links, HTML source editing and Markdown undo across files. The installer still needs manual testing.
3. After both jobs succeed, [the publisher](../scripts/rolling-alpha/publish.mjs) stages all three files and checks GitHub's SHA-256 digests against local hashes. It keeps the previous downloads under backup names during the swap, updates the current build link and moves the tag with a lease. The filenames and download links stay stable. Release highlights remain hand-written.
4. Main runs are serialized. Superseded builds skip publication or roll back if a newer push arrives during staging. A failed check leaves the release untouched. GitHub does not provide an atomic multi-file swap, so links can briefly be unavailable during publication.

For a transient failure, rerun the failed jobs in Actions while the commit is still current. If publication was interrupted, inspect the tag and asset hashes before removing any `backup-` or `stage-` files. Restore missing canonical filenames from the matching backups first. To change versions, coordinate the package version, workflow filenames, publisher names, release and tag. To test rollback locally, run `node --test scripts/rolling-alpha/*.test.mjs`.

## 1. Automated Verification Gates

Run these locally before a release candidate. Performance budgets use the [reference machine](../bench/README.md) and remain local.

| Gate | Command | Verifies |
| :--- | :--- | :--- |
| Type check | `npm run typecheck` | Renderer and Node/Electron TypeScript configs |
| Lint | `npm run lint` | ESLint (including `eslint-rules/`) and Stylelint |
| Doc drift | `npm run docs:check` | Config keys, budget rows, block inventory, and doc paths |
| Unit & integration | `npm test` | Full Vitest suite (includes `docs:check` and markdown corpus gates) |
| Build & smoke | `npm run smoke` | Production build, preload bridge, IPC round trip, `@parcel/watcher` |
| Desktop E2E | `npm run test:desktop` | Core workflows, terminal helper, save failures, restart and draft recovery, renderer crash recovery |
| Layout | `npm run test:layout` | Workspace and Notebook shells, alignment, typography, narrow panes |
| Packaged Mac | `npm run test:packaged:mac` | Unpacked `release/mac-arm64/` bundle signature, watcher, terminal, recovery |
| Performance budgets | `npm run bench` | All active gates in `config/budgets.json` against a fresh bench workspace |

---

## 2. Test-Worthy Gate (Alpha & Dogfooding)

Complete these items before daily-driving on real notes or handing builds to early testers:

### Baseline & CI
- Commit a clean baseline on `main` and version pre-releases explicitly (for example, `0.1.0-alpha.1` in `package.json`) with matching git tags.
- Verify the rolling alpha workflow completed successfully for the intended commit.

### Runtime Resilience & Diagnostics
- **Single-instance lock (done):** `app.requestSingleInstanceLock()` in `src/main/index.ts` (skipped under `--smoke-test`); a second launch focuses the existing window, so two processes never contend over app-data files (`workspaces.json`, `settings.json`, `history/`). The lock follows `userData`, so test profiles stay apart.
- **Crash & error logging (done):** `uncaughtException`, `unhandledRejection`, `render-process-gone` and `child-process-gone` go to `userData/logs/diagnostics.log` (`src/main/diagnostics.ts`, rolled at `diagnosticsLogLimitBytes`). A crashed window reloads once with a notice that unsaved edits were lost; another crash within `rendererReloadWindowMs` asks Reload or Quit (`scripts/desktop/crash-recovery.mjs`).
- **Window state persistence (done):** bounds and maximized state in `userData/window-state.json` (`src/main/window-state.ts`), restored on launch and fitted to the displays connected now.

### Manual Dogfooding & Soak Checklist
Daily-drive the packaged build on a **backed-up copy** of real notes alongside a live coding agent, checking scenarios synthetic tests do not cover:
- **Sleep/wake:** Suspend and wake the machine with a workspace open and verify external file changes still appear live.
- **External batch churn:** Run `git checkout`, `git pull`, or bulk agent edits while tabs are open and dirty; verify External Changes review, ConflictBar, and History restore.
- **Edge-case files:** Test paths with spaces/Unicode/emoji, symlinks, read-only files, files larger than `textSizeLimitBytes`, real `.docx`/`.pdf`/`.canvas` files, and cloud-synced folders.
- **Long-session memory:** Repeatedly open and close large boards, PDFs, and HTML cards; watch `boardMemory` headroom against `config/budgets.json` and the `docs/VISION.md` optimization target so memory does not climb over time.
- **Windows pass (when targeting Windows):** Run `npm run package:win` from the project root on Mac or Windows. In `release/windows-x64/`, use the Setup EXE for installation or extract the entire ZIP before launching `Notes App.exe`. Test on Windows x64 and verify the file watcher, ConPTY terminals, atomic-rename retries, case-only renames, and menu behavior.

### Tester Packaging
- After editing `public/icon.svg`, run `npm run icon` and include the refreshed `public/icon.png`. Electron Builder converts this 1024px artwork to platform icons during packaging.
- The rolling alpha workflow archives the Mac bundle with `ditto`. Include brief tester instructions (test on a backed-up folder, how to open an unsigned alpha build, and how to attach logs and app version to bug reports).

---

## 3. Release-Worthy Gate (Public Distribution)

Defer these until dogfooding and alpha testing settle:

### Code Signing, Entitlements & Notarization
- **macOS:** Sign with an Apple Developer ID certificate, add explicit hardened-runtime entitlements (resolving the ad-hoc library-validation warning from `electron-builder`), and notarize with Apple so Gatekeeper allows normal launch.
- **Windows:** Sign installers and binaries with an Authenticode certificate to avoid SmartScreen blocks.

### Installers, Architectures & Update Policy
- Switch `package.json`'s `build` targets from `dir` to distributable installers (macOS `.dmg`/`.zip` for `arm64` / `x64` or universal; Windows NSIS or MSI).
- **Settings → General → Check for updates** compares the commit embedded by GitHub Actions with the rolling alpha tag. Local builds without a commit show the published ID only. The check runs on request. If the IDs differ or the local ID is missing, Settings offers direct browser downloads for Windows x64 (installer and portable ZIP) or macOS arm64 (ZIP). **View downloads** remains available on all platforms. Installation is manual.
- Before enabling installation in the app, sign both platforms, notarize macOS, assign increasing versions to published builds, and publish matching updater metadata alongside the signed artifacts. Test upgrading from the previous installed version with unsaved notes and verify recovery after an interrupted download. Keep the portable ZIP on manual updates.

### Public Repository & Product Completeness
- Add a root license file, third-party license notices, a changelog, and an in-app About / version view.
- Decide whether to register OS file associations (`.canvas`, `.page`, `.kanban`, `.md`).
- Tighten active gates in `config/budgets.json` toward the optimization targets in `docs/VISION.md` (especially `boardMemory`).

### Tagged Release Pipeline
- Automate tagged release builds in CI (build, sign, notarize, publish checksums).
- Run packaged smoke checks against the final signed installer output—not only the unpacked `dir` build—before publishing a release.
