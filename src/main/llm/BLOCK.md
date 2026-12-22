# llm

> **Process:** main.

## Purpose

Sends model and task requests to Ollama or an OpenAI-compatible endpoint. Main stores the connection settings and processes task responses.

## Contract

[`src/contracts/llm.ts`](../../contracts/llm.ts) (`llm:getConfig`, `llm:saveConfig`, `llm:listModels`, `llm:runTask`, `llm:cancel`, `llm:changed`). Pure helpers live in `src/shared/llm/tasks.ts`, `src/shared/llm/svg.ts`, and `src/shared/llm/insert.ts`.

## Task availability

`tasksWithModel` includes tasks with a model override or a default model. Main loads the configuration before the first window opens. The native menu uses `runnableTasks()`. Article filters the same list for the current selection and leaves the native menu in place when no task applies.

## Persistence

App-wide config is stored atomically in `<userData>/llm.json` with `0o600` permissions. Main returns `hasApiKey` to the renderer. Requests to the configured endpoint can carry the stored key as a bearer token.

Settings can export a single saved task to a new workspace Markdown file and import a reviewed copy under a fresh ID. `src/shared/llm/task-markdown.ts` handles frontmatter and the prompt body. Files have no authority to change connections or run tasks.

## Safety & Limits

- Endpoints are restricted to `http:` and `https:`.
- Every request uses `llmTimeoutMs` (`config/behavior.json`), a 2 MiB response body cap, and per-request `AbortController` cancellation.
- Generated SVGs pass through `extractSvgs` / `sanitizeSvg` (`src/shared/llm/svg.ts`), stripping `<think>` blocks, `<script>`, `<foreignObject>`, embedded frames, inline `on*` handlers, and remote `href`/`url()` references before the renderer writes workspace files through `write-path` into `<svgDir>/<article-slug>/` (default `assets/svg/<article-slug>/`) using relative Markdown links.

## Budget rows owned

none

## Tests

[Service tests](llm.test.ts) cover model availability, configuration, requests and task results. [Desktop checks](../../../scripts/desktop/llm-and-page.mjs) exercise the app with a local test server.
