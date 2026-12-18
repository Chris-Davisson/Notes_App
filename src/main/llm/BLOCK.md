# Block: `llm`

Process: `main`

## Job

Owns Notes App's local and OpenAI-compatible LLM API connection (primarily Ollama) and reusable prompt task execution (SVG icons, animated SVG cycles, Markdown insertion, selection polishing, and article frontmatter helpers). All HTTP traffic and optional API keys stay in main (`ARCHITECTURE.md` §2).

## Contract

`src/contracts/llm.ts` (`llm:getConfig`, `llm:saveConfig`, `llm:listModels`, `llm:runTask`, `llm:cancel`, `llm:changed`). Pure helpers live in `src/shared/llm/tasks.ts`, `src/shared/llm/svg.ts`, and `src/shared/llm/insert.ts`.

## Persistence

App-wide config is stored atomically in `<userData>/llm.json` with `0o600` permissions. The raw `apiKey` never leaves main (`hasApiKey: boolean` is returned to the renderer).

## Safety & Limits

- Endpoints are restricted to `http:` and `https:`.
- Every request uses `llmTimeoutMs` (`config/behavior.json`), a 2 MiB response body cap, and per-request `AbortController` cancellation.
- Generated SVGs pass through `extractSvgs` / `sanitizeSvg` (`src/shared/llm/svg.ts`), stripping `<think>` blocks, `<script>`, `<foreignObject>`, embedded frames, inline `on*` handlers, and remote `href`/`url()` references before the renderer writes workspace files through `write-path` into `<svgDir>/<article-slug>/` (default `assets/svg/<article-slug>/`) using relative Markdown links.

## Budget rows owned

None. Runs strictly on explicit user action (Settings model test, Article/Editor right-click, or Command Palette).
