# Bench

`npm run bench:generate` builds `bench/workspace/` from `scripts/bench/spec.ts` (mirrors `docs/VISION.md` §1 "Bench Workspace"). `npm run bench` builds the app, runs every probe in `scripts/bench/probes/`, and checks results against `config/budgets.json`.

Budgets are local gates on the reference machine below, not CI gates.

Each run generates a fresh temporary workspace and uses an isolated Electron profile. All probes in the run share this profile, including the preparation and restore steps for cold start. The run leaves your existing `bench/workspace/` untouched.

## Reference machine

Chris's MacBook Pro. On macOS `boardMemory` counts each process's physical footprint (`footprint`, what Activity Monitor's Memory column shows); on Windows it counts private bytes.

| Part | Value |
| :--- | :--- |
| Machine | MacBook Pro |
| OS | macOS |
| Chip | Apple M5 Pro (arm64) |
| Memory | 24 GB |
| Displays | 2560 × 1440 external; 3024 × 1964 Retina built in |

## Generated media

PNG, SVG, and PDF files are valid. `media/video/clip.mp4` is an MP4 container with an opaque payload: right type and size, not playable. The spec's JPEGs are generated as PNGs.
