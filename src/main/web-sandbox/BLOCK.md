# web-sandbox

> **Owning phase: Phase 5 (5a).** Process: main.

## Purpose

`workspace-web://` pages: capability tokens, scope, the page CSP, unsaved-text overlays, change detection for hot reload, and the rules for page frames, PDF frames and YouTube frames in the app window (VISION Clarification 2; Phase 5 decisions 20, 35).

## Contract

[`src/contracts/web-sandbox.ts`](../../contracts/web-sandbox.ts): `WEB_SCHEME`, `WEB_HOST`, the URL shape (`webPageUrl`, `parseWebUrl`), `WEB_PAGE_CSP`, `WEB_FRAME_SANDBOX`, `web:mount`, `web:unmount`, `web:overlay`, `web:changed`, `web:key`.

## Behavior

- `mount(path)` takes a granted `.html` file and returns a 128-bit random token and the page's URL, `workspace-web://page/<token>/<file name>`. Every page is on the one host, so Chromium keeps every page frame in one renderer process (Phase 5 decision 1). The scope is the file's folder; at the workspace root it is the file alone. Tokens live in memory; `unmount` revokes one, and the workspace closing revokes all (`onClosed` from `src/main/workspace.ts`).
- The handler (installed in `src/main/index.ts`; scheme privileges in `src/main/schemes.ts`): an unknown token or another workspace is 403; `.`, `..`, empty, or separator-bearing segments are 400 (the URL parser already folds `../` at the path root, which leaves no token); a path outside the scope is 403; a file whose real path leaves the scope's real folder (a symlink) is 403; a missing file is 404 and recorded. Text types (`WEB_TEXT_TYPES` in `src/shared/mime`) up to `textSizeLimitBytes` are served whole; everything else streams with Range (`src/main/range-response.ts`, shared with media-protocol); an unknown type is `application/octet-stream`. Every response carries `WEB_PAGE_CSP`, `no-store`, `nosniff` and `Access-Control-Allow-Origin: *`. No response allows the network (decision 7).
- Overlays: `web:overlay` holds an open buffer's unsaved text, served in place of the file for text types; overlays are kept only while a page is mounted.
- Each page records the files its current load requested, with a fingerprint of what it was served (text by decoded content, so a BOM or a save of the same text is not a change; streamed files by mtime and size; `missing`). A request for the entry document starts the list again. `filesChanged` (fed with every watcher change and write-path mutation) and every overlay change compare what would be served now; a page with a difference is reported once per `webReloadDebounceMs` burst through `onChanged` (main emits `web:changed`).
- `guardWebFrames` (`frames.ts`) on the app window: subframe navigation is allowed only to a live token's URL from a blank frame or from the same token, plus `about:blank` and `about:srcdoc`; PDF frames follow `pdfNavigationAllowed`: a frame of the app's document may load an open-workspace PDF (media-protocol's `isWorkspacePdfUrl`) from a blank frame or a previous PDF URL, and Chromium's viewer origin may load under that frame or under a viewer frame (decision 20). YouTube frames follow `youtubeNavigationAllowed`: a frame of the app's document may load a `youtube-nocookie.com/embed/<id>` URL (`src/shared/youtube`) from a blank frame or another embed, and frames inside a YouTube frame may go to any `https:` URL (decision 35). Everything else is cancelled and nothing is handed to the system browser (decision 8). `before-input-event` matches the keymap (`src/shared/keymap`) when the focused frame is a page, or is or sits inside a PDF or YouTube frame, and forwards the key as `web:key` (decisions 9, 20, 35). `src/main/index.ts` denies every permission whose requesting URL is a page or an opaque origin, gives YouTube frames fullscreen only, and sets the app's Referer on YouTube embed requests (decisions 35, 36).

## Dependencies

access, media-protocol (`isWorkspacePdfUrl`, `PDF_VIEWER_ORIGIN`), watcher and write-path (through the change feed `src/main/workspace.ts` composes), config (`textSizeLimitBytes`, `webReloadDebounceMs`, `keymap`)

## Budget rows owned

none

## Tests

`web-sandbox.test.ts` (real temp workspace and `Access`): tokens and URL shape, types and headers, the page CSP allows no network, Range, `../` and encoded escapes, unknown tokens and hosts and methods, unmounted tokens, a closed workspace, another page's folder, the root-level rule, a symlink out of the folder, the loaded-file list and its reset, change bursts reported once, unchanged rewrites not reported, a created missing file, overlays served and cleared, overlays only while mounted, and frame navigation rules for pages, PDFs and YouTube.
