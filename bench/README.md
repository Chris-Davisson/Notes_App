# Bench

`npm run bench:generate` builds `bench/workspace/` from `scripts/bench/spec.ts` (mirrors VISION §1 "Bench Workspace"). `npm run bench` builds the app, runs every probe in `scripts/bench/probes/`, and checks results against `config/budgets.json`.

Budgets are local gates on the reference machine below, not CI gates.

## Reference machine

| Part | Value |
| :--- | :--- |
| OS | Windows 11 (build 26200) |
| CPU | Intel Core i5-9600K @ 3.70 GHz |
| RAM | 32.0 GB DDR4 |
| GPU | AMD Radeon RX 9060 XT 16 GB |
| Display resolution | 2560 × 1440 |
| Display scale | 100% |

## Generated media

PNG, SVG, and PDF files are valid. `media/video/clip.mp4` is an MP4 container with an opaque payload: right type and size, not playable. The spec's JPEGs are generated as PNGs. Drop real files into the generator if a phase needs decodable video or JPEG.
