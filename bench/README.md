# Benchmarks

`npm run bench` builds the app, generates a temporary workspace, and runs the [probes](../scripts/bench/probes/) against [the active budgets](../config/budgets.json). Each probe launches Electron with the same isolated Power profile. Cold start uses a preparation launch and a restore launch. The runner removes the temporary directory on completion.

`npm run bench:generate` separately builds `bench/workspace/` from the [workspace specification](../scripts/bench/spec.ts). A benchmark run leaves that directory untouched. The [configuration reference](../docs/VISION.md#1-configuration) lists the fixture composition and limits.

## Recorded run

Local macOS run on 2026-12-18 on branch `phase2-trust`. Ten of eleven probes passed. The board memory probe measured 867,861,504 bytes against a limit of 786,432,000 bytes.

| Probe | Measured | Active limit |
| --- | ---: | ---: |
| `coldStart` | 489.02 ms | ≤ 3,000 ms |
| `openNote` | 22.10 ms | ≤ 200 ms |
| `keystrokeToPaint` | 8.90 ms | ≤ 33 ms |
| `panZoom` | 120 fps, 41.70 ms longest frame | ≥ 30 fps, ≤ 67 ms |
| `enterCardRich` | 20.60 ms | ≤ 300 ms |
| `enterCardMonaco` | 28.30 ms | ≤ 600 ms |
| `externalChangeVisible` | 71.00 ms | ≤ 1,000 ms |
| `searchFirstResults` | 21.80 ms | ≤ 100 ms |
| `indexOnOpen` | 2,763 ms | ≤ 10,000 ms |
| `idleCpu` | 0.00% | ≤ 1% |
| **`boardMemory`** | **827.66 MiB** | **≤ 750 MiB** |

The [board memory probe](../scripts/bench/probes/board-memory.ts) samples all app processes after a pan away and back. Ten live cards were mounted in this run. The probe reports a combined process footprint and does not isolate the memory of any individual editor.

## Reference machine

On macOS `boardMemory` counts each process's physical footprint (`footprint`, what Activity Monitor's Memory column shows). On Windows it counts private bytes.

| Part | Value |
| :--- | :--- |
| Machine | MacBook Pro |
| OS | macOS |
| Chip | Apple M5 Pro (arm64) |
| Memory | 24 GB |
| Displays | 2560 × 1440 external; 3024 × 1964 Retina built in |

## Generated media

PNG, SVG, and PDF files are valid. `media/video/clip.mp4` contains a placeholder payload and cannot play. The generator writes PNG data to the JPEG paths.
