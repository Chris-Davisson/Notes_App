# media-protocol

> **Process:** main.

## Purpose

Streams images, video, audio, fonts and PDFs from the active workspace through `canvas-file://`. The protocol supports HTTP Range requests.

## Contract

[`src/contracts/media-protocol.ts`](../../contracts/media-protocol.ts): `MEDIA_SCHEME`, URL helpers (`mediaUrl`, `parseMediaUrl`).

## Behavior

- The scheme is registered privileged (standard, secure, fetch, stream) in `src/main/schemes.ts`; the handler is installed on the default session in `src/main/index.ts`.
- A request names the workspace by id; a URL for another workspace (or none open) is refused (403). The path goes through `toWsPath` (400 when invalid) and `access.resolve` (403 when not granted, missing, or a symlink out of the root).
- Only the image, video, audio, font, and PDF types in `MEDIA_TYPES` (`src/shared/mime`) are served (415 otherwise). SVG gets a sandboxing `Content-Security-Policy`, a PDF gets `Content-Security-Policy: sandbox` (Chromium's viewer still renders it), and every response gets `nosniff` and `no-store`.
- `isWorkspacePdfUrl(url, workspaceId)` and `PDF_VIEWER_ORIGIN` feed the PDF frame rule in `web-sandbox`'s `frames.ts`.
- `pdf-place.ts` answers `pdf:currentPage` and `pdf:goToPage`: it finds the viewer frame whose parent is the app's frame for that same workspace PDF and runs one fixed expression against Chromium's viewer `viewport` (page as a checked integer). Anything else, or a viewer without that API, answers null or false.
- Range and streaming live in `src/main/range-response.ts`, shared with `web-sandbox`. `Range: bytes=a-b`, `a-`, and `-n` answer 206 with `Content-Range`; an unsatisfiable range answers 416. HEAD answers headers only. Files stream from disk without buffering whole files in memory.
- `APP_CSP` allows `canvas-file:` in `img-src`, `media-src`, `font-src`, and `frame-src` (PDFs), never `connect-src`, so renderer `fetch()` cannot read local files through it.

## Dependencies

access

## Budget rows owned

none

## Tests

`media-protocol.test.ts` (real temp workspace and `Access`): whole files with encoded path segments, every Range form, 416, HEAD, denied paths (outside the root, another workspace, symlink escape, no workspace), types off the allowlist, SVG CSP, PDF served sandboxed with Range, PDF URLs of the open workspace only, empty files.
