# Notes App — Testing & Release Process

Prescriptive verification gates for taking **Notes App** from a green local build to **test-worthy** (daily dogfooding and early testers) and then to **release-worthy** (signed public distribution).

For current system architecture and runtime conventions, see [`ARCHITECTURE.md`](../ARCHITECTURE.md). For design principles and non-goals, see [`VISION.md`](VISION.md).

---

## 1. Automated Verification Gates

Run these before cutting any test or release build:

| Gate | Command | Verifies |
| :--- | :--- | :--- |
| Type check | `npm run typecheck` | Renderer and Node/Electron TypeScript configs |
| Lint | `npm run lint` | ESLint (including `eslint-rules/`) and Stylelint |
| Doc drift | `npm run docs:check` | Config keys, budget rows, block inventory, and doc paths |
| Unit & integration | `npm test` | Full Vitest suite (includes `docs:check` and markdown corpus gates) |
| Build & smoke | `npm run smoke` | Production build, preload bridge, IPC round trip, `@parcel/watcher` |
| Desktop E2E | `npm run test:desktop` | Core workflows, terminal helper, save failures, restart and draft recovery |
| Layout | `npm run test:layout` | Workspace and Notebook shells, alignment, typography, narrow panes |
| Packaged Mac | `npm run test:packaged:mac` | Unpacked `release/mac-arm64/` bundle signature, watcher, terminal, recovery |
| Performance budgets | `npm run bench` | All active gates in `config/budgets.json` against a fresh bench workspace |

---

## 2. Test-Worthy Gate (Alpha & Dogfooding)

Complete these items before daily-driving on real notes or handing builds to early testers:

### Baseline & CI
- Commit a clean baseline on `main` and version pre-releases explicitly (for example, `0.1.0-alpha.1` in `package.json`) with matching git tags.
- Expand `.github/workflows/ci.yml` beyond `tokens` / `typecheck` / `lint` / `test` on Linux to also run `npm run docs:check` and `npm run build` (plus macOS/Windows jobs when testing those platforms).

### Runtime Resilience & Diagnostics
- **Single-instance lock:** Call `app.requestSingleInstanceLock()` in `src/main/index.ts` and focus the existing window on `second-instance`, enforcing the single-window invariant in `docs/VISION.md` so two processes never contend over app-data files (`workspaces.json`, `settings.json`, `history/`).
- **Crash & error logging:** Handle `uncaughtException` and `unhandledRejection` in `src/main/index.ts`, write diagnostic logs under Electron `userData`, and show a clear reload/recovery prompt on `render-process-gone` instead of failing silently.
- **Window state persistence:** Persist and restore window bounds and maximized state in `src/main/window.ts` (clamped to currently connected displays).

### Manual Dogfooding & Soak Checklist
Daily-drive the packaged build on a **backed-up copy** of real notes alongside a live coding agent, checking scenarios synthetic tests do not cover:
- **Sleep/wake:** Suspend and wake the machine with a workspace open and verify external file changes still appear live.
- **External batch churn:** Run `git checkout`, `git pull`, or bulk agent edits while tabs are open and dirty; verify External Changes review, ConflictBar, and History restore.
- **Edge-case files:** Test paths with spaces/Unicode/emoji, symlinks, read-only files, files larger than `textSizeLimitBytes`, real `.docx`/`.pdf`/`.canvas` files, and cloud-synced folders.
- **Long-session memory:** Repeatedly open and close large boards, PDFs, and HTML cards; watch `boardMemory` headroom against `config/budgets.json` and the `docs/VISION.md` optimization target so memory does not climb over time.
- **Windows pass (when targeting Windows):** Run `npm run package:win` from the project root on Mac or Windows. In `release/windows-x64/`, use the Setup EXE for installation or extract the entire ZIP before launching `Notes App.exe`. Test on Windows x64 and verify the file watcher, ConPTY terminals, atomic-rename retries, case-only renames, and menu behavior.

### Tester Packaging
- After editing `public/icon.svg`, run `npm run icon` and include the refreshed `public/icon.png`. Electron Builder converts this 1024px artwork to platform icons during packaging.
- Add a shareable archive target (`.zip` or `.dmg` on macOS) alongside `dir` in `package.json`, and include brief tester instructions (test on a backed-up folder, how to open an unsigned alpha build, and how to attach logs and app version to bug reports).

---

## 3. Release-Worthy Gate (Public Distribution)

Defer these until dogfooding and alpha testing settle:

### Code Signing, Entitlements & Notarization
- **macOS:** Sign with an Apple Developer ID certificate, add explicit hardened-runtime entitlements (resolving the ad-hoc library-validation warning from `electron-builder`), and notarize with Apple so Gatekeeper allows normal launch.
- **Windows:** Sign installers and binaries with an Authenticode certificate to avoid SmartScreen blocks.

### Installers, Architectures & Update Policy
- Switch `package.json`'s `build` targets from `dir` to distributable installers (macOS `.dmg`/`.zip` for `arm64` / `x64` or universal; Windows NSIS or MSI).
- Make an explicit decision on updates: keep the app strictly offline with manual downloads, or design an opt-in release check / auto-updater and update `docs/VISION.md` and `ARCHITECTURE.md` in the same change.

### Public Repository & Product Completeness
- Add a root license file, third-party license notices, a changelog, and an in-app About / version view.
- Decide whether to register OS file associations (`.canvas`, `.page`, `.kanban`, `.md`).
- Tighten active gates in `config/budgets.json` toward the optimization targets in `docs/VISION.md` (especially `boardMemory`).

### Tagged Release Pipeline
- Automate tagged release builds in CI (build, sign, notarize, publish checksums).
- Run packaged smoke checks against the final signed installer output—not only the unpacked `dir` build—before publishing a release.
