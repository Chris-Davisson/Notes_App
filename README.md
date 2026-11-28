# Notes App

Local-first, AI-native note-taking and interactive workspace. Electron, React, TypeScript.

Plan: `docs/README.md`. Current architecture: `ARCHITECTURE.md`.

## Requirements

Node 22.22.2 or later. Windows PowerShell 5.1 has no `&&`; run commands one at a time or use PowerShell 7.

## Commands

| Command | Does |
| :--- | :--- |
| `npm install` | Install dependencies |
| `npm run dev` | Vite dev server plus Electron with hot reload |
| `npm start` | Production build, then run |
| `npm run smoke` | Build, launch, check the page, preload bridge, and `@parcel/watcher`; prints `smoke: ok` and exits 0 |
| `npm run typecheck` / `npm run lint` / `npm test` | Checks (CI runs these) |
| `npm run docs:check` | Doc drift: config keys, budget rows, blocks, paths, decision references and phase status against the repo (also inside `npm test`, and in CI) |
| `npm run bench:generate` | Build `bench/workspace/` |
| `npm run bench` | Run budget probes against `bench/workspace/` |
| `npm run package:win` | Unpacked Windows build in `release/win-unpacked/`; check it with `(Start-Process ".\release\win-unpacked\Notes App.exe" -ArgumentList "--smoke-test" -Wait -PassThru).ExitCode` (0 = ok) |
