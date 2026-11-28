# media-protocol

> **Owning phase: Phase 2.** Process: main.

## Purpose

`canvas-file://` streaming with HTTP Range, granted paths only. Ported from StrataCanvas `electron/main.ts` (VISION §2).

## Contract

[`src/contracts/media-protocol.ts`](../../contracts/media-protocol.ts): `MEDIA_SCHEME`, the URL shape (`mediaUrl`, `parseMediaUrl`).

## Behavior

- The scheme is registered privileged (standard, secure, fetch, stream) in `src/main/schemes.ts`; the handler is installed on the default session in `src/main/index.ts`.
- A request names the workspace by id; a URL for another workspace (or none open) is refused (403). The path goes through `toWsPath` (400 when invalid) and `access.resolve` (403 when not granted, missing, or a symlink out of the root).
- Only the image, video, audio and PDF types in `MEDIA_TYPES` are served (415 otherwise). SVG gets a sandboxing `Content-Security-Policy`, a PDF `Content-Security-Policy: sandbox` (Chromium's viewer still renders it, Phase 5 decision 18), every response `nosniff` and `no-store`.
- `isWorkspacePdfUrl(url, workspaceId)` and `PDF_VIEWER_ORIGIN` feed the PDF frame rule in web-sandbox's `frames.ts` (Phase 5 decision 20).
- Content types are `MEDIA_TYPES` in `src/shared/mime`. Range and streaming are `src/main/range-response.ts`, shared with web-sandbox. `Range: bytes=a-b`, `a-` and `-n` answer 206 with `Content-Range`; an unsatisfiable range 416. HEAD answers headers only. The file streams from disk; nothing is read into memory.
- The app CSP allows `canvas-file:` for `img-src`, `media-src` and `frame-src` (PDFs), not `connect-src`, so `fetch()` from the renderer cannot reach it.

## Dependencies

access

## Budget rows owned

none

## Tests

`media-protocol.test.ts` (real temp workspace and `Access`): whole files with encoded path segments, every Range form, 416, HEAD, denied paths (outside the root, another workspace, symlink escape, no workspace), types off the allowlist, SVG CSP, PDF served sandboxed with Range, PDF URLs of the open workspace only, empty files.
