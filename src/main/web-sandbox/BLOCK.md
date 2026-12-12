# web-sandbox

> **Process:** main.

## Purpose

`workspace-web://` pages: capability tokens, folder and inline scopes, `WEB_PAGE_CSP` / `WEB_INLINE_CSP`, unsaved-text overlays, hot-reload change detection, and navigation/hotkey rules for page, PDF, and YouTube frames (`docs/VISION.md` Clarification 2).

## Contract

[`src/contracts/web-sandbox.ts`](../../contracts/web-sandbox.ts): `WEB_SCHEME`, `WEB_HOST`, URL helpers (`webPageUrl`, `parseWebUrl`), `WEB_PAGE_CSP`, `WEB_INLINE_CSP`, `WEB_FRAME_SANDBOX`, `web:mount`, `web:mountInline`, `web:unmount`, `web:overlay`, `web:changed`, `web:key`.

## Behavior

- `mount(path)` takes a granted `.html` file and returns a 128-bit random token and URL `workspace-web://page/<token>/<file name>`. One shared host keeps all page frames in one Chromium renderer process while `<iframe sandbox="allow-scripts">` gives each an opaque origin. Scope is the file's folder (or the file alone at the workspace root). Tokens live in memory and are revoked on `unmount` or workspace close.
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
