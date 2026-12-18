# web-sandbox

> **Process:** main.

## Purpose

`workspace-web://` pages: capability tokens, folder and inline scopes, `WEB_PAGE_CSP` / `WEB_INLINE_CSP`, unsaved-text overlays, hot-reload change detection, and navigation/hotkey rules for page, PDF, and YouTube frames (`docs/VISION.md` Clarification 2).

## Contract

[`src/contracts/web-sandbox.ts`](../../contracts/web-sandbox.ts): `WEB_SCHEME`, `WEB_HOST`, URL helpers (`webPageUrl`, `parseWebUrl`), `WEB_PAGE_CSP`, `WEB_INLINE_CSP`, `WEB_FRAME_SANDBOX`, `web:mount`, `web:mountInline`, `web:unmount`, `web:getPermissions`, `web:setPermissions`, `web:reapprove`, `web:revokePermissions`, `web:bridge`, `web:overlay`, `web:changed`, `web:key`, `web:permissionsChanged`, `web:workspaceFilesChanged`, `web:fileWritten`.

## Behavior

- `mount(path)` takes a granted `.html` file and returns a 128-bit random token, URL `workspace-web://page/<token>/<file name>`, per-mount `bridgeId`, and current capability state. One shared host keeps all page frames in one Chromium renderer process while `<iframe sandbox="allow-scripts">` gives each an opaque origin. Scope is the file's folder (or the file alone at the workspace root). Tokens live in memory and are revoked on `unmount` or workspace close.
- **Opt-in per-file capabilities (`apps.ts`, `bridge.ts`, `sdk.ts`):** Every `.html` page starts strictly sandboxed and offline (`read: 'none'`, `write: 'none'`, `origins: []`). Users may grant narrow per-file capabilities (Read folder/workspace, Write folder/workspace, explicit `http:`/`https:` API origins — no wildcards) stored in `<userData>/web-apps.json` (`0o600`, never in the workspace) alongside the entry file's SHA-256 hash. Entry `.html` responses inject a frozen `window.notes` `postMessage` SDK (`listFiles`, `readText`, `readJson`, `writeText`, `writeJson`, `openFile`, `fetch`, `onFilesChanged`). All bridge calls execute strictly in main: writes route through `write-path` (recording History; only note and data files such as `.md`, `.txt`, `.csv` and `.json`, never hidden paths, build manifests or files with unsaved edits), and `notes.fetch` proxies through main with strict origin allowlist checking (including per-hop manual redirect validation, 2 MiB limit, and `syncTimeoutMs` timeout) while `WEB_PAGE_CSP` remains strictly offline. The code files an approved page loads (`.js`, `.mjs`, `.html`, `.svg`, `.wasm`…) are pinned too, checked before they are served. Only saves from the app's own editor refresh these hashes for active grants; any other change (outside edits, sync, agents, moves) pauses capabilities (`paused: true`) until explicitly re-approved.
- `mountInline(html)` mounts a self-contained inline HTML/CSS/JS string (capped at `textSizeLimitBytes`) from a `.page` or `.canvas` text node under `workspace-web://page/<token>/index.html` with `WEB_INLINE_CSP` (inline scripts/styles + `data:`/`blob:` only, zero network, zero disk/workspace file access — any other path returns 403).
- The handler (installed in `src/main/index.ts`; scheme privileges in `src/main/schemes.ts`): unknown token or other workspace → 403; `.`, `..`, empty, or separator-bearing segments → 400; out-of-scope or escaping symlink → 403; missing file → 404 (recorded so later creation triggers reload). Text types (`WEB_TEXT_TYPES` in `src/shared/mime`) up to `textSizeLimitBytes` serve whole; other types stream with Range (`src/main/range-response.ts`, shared with `media-protocol`); unknown types serve as `application/octet-stream`. Every response carries its CSP (`WEB_PAGE_CSP` or `WEB_INLINE_CSP`), `no-store`, `nosniff`, and `Access-Control-Allow-Origin: *`. No response allows network access.
- Overlays: `web:overlay` serves an open buffer's unsaved text ahead of disk for text types while any page is mounted.
- Change tracking: each mounted page records every requested file with a fingerprint (decoded text content, streamed file mtime+size, or `missing`), resetting when the entry document reloads. `filesChanged` (from watcher + `write-path`) and overlay updates compare current state and emit `web:changed` once per `webReloadDebounceMs` burst.
- `guardWebFrames` (`frames.ts`) on the app window: subframe navigation is allowed only to a live token's URL (from blank or same token), `about:blank`, `about:srcdoc`, open-workspace PDFs + Chromium's PDF viewer origin (`pdfNavigationAllowed`), and YouTube embeds (`youtubeNavigationAllowed`: `youtube-nocookie.com/embed/<id>` and `https:` frames inside a YouTube frame). Everything else is cancelled. `before-input-event` matches `keymap` (`src/shared/keymap`) when focus is inside a page, PDF, or YouTube frame and forwards `web:key`. `src/main/index.ts` denies all permissions for pages/opaque origins, grants fullscreen only to YouTube frames, and sets `Referer` on YouTube embed requests.

## Dependencies

access, media-protocol (`isWorkspacePdfUrl`, `PDF_VIEWER_ORIGIN`), watcher and write-path (through `src/main/workspace.ts`), config (`textSizeLimitBytes`, `webReloadDebounceMs`, `keymap`)

## Budget rows owned

none

## Tests

`web-sandbox.test.ts` (real temp workspace and `Access`): tokens and URL shape, types and headers, offline CSP, inline HTML sandbox (`mountInline` + `WEB_INLINE_CSP`), Range, `../` and encoded escapes, unknown tokens/hosts/methods, unmounted tokens, closed workspace, sibling/root scope rules, symlink escapes, loaded-file list reset, debounced change bursts, overlays, and frame navigation rules for pages, PDFs, and YouTube.
