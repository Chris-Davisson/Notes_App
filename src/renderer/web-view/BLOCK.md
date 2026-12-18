# web-view

> **Process:** renderer.

## Purpose

Live Web View pane and board HTML cards: renders a workspace `.html` page inside an offline sandboxed `workspace-web://` iframe and reloads it when its files or unsaved buffers change (`docs/VISION.md` Clarification 2).

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts) (`LiveWebViewProps`). Communicates with `web-sandbox` via `web:mount`, `web:unmount`, `web:overlay`, and `web:changed` ([`src/contracts/web-sandbox.ts`](../../contracts/web-sandbox.ts)).

## Behavior

- `LiveWebView.tsx`: requests a capability token (`web:mount`) and renders `<iframe sandbox="allow-scripts">` (`WEB_FRAME_SANDBOX`); unmounting revokes the token. `onReady` fires on first load (or error). With `autoFocus`, focuses the frame on load. In pane view (`!card`), displays a slim permissions bar and collapsible drawer for configuring per-file Read, Write, and API origin grants (and re-approving paused files after external changes). Authenticates iframe `postMessage` calls by `event.source === iframe.contentWindow` and per-mount `bridgeId`, guards against overwriting open unsaved buffers, forwards calls to `web:bridge`, and pushes scoped `web:workspaceFilesChanged` updates into `window.notes.onFilesChanged`.
- On `web:changed` for its token, reloads immediately while the window is visible, or defers until the window becomes visible. Only a pane's active tab mounts, so inactive tabs do not run.
- `overlay.ts`: one sync listener per `buffer-store`. While any page is mounted, debounces (`webReloadDebounceMs`) unsaved buffer edits inside a mounted page's scope and pushes them via `web:overlay` (clearing with `null` once saved or closed). Buffers already dirty when a page mounts (`unsavedPaths`) are pushed immediately.
- Board HTML cards render `LiveWebView` unfocused via `view-renderers`'s `renderPage`, mounting and unmounting with the card.
- Frame background uses `--color-web-page-bg` so pages without an explicit background match standard browser white across themes.

## Dependencies

buffer-store, web-sandbox (IPC), config (`webReloadDebounceMs`)

## Budget rows owned

none

## Tests

`overlay.test.ts`: dirty buffers in scope are debounced, sent, and cleared on save; out-of-scope and clean buffers are ignored; root-level pages cover only their own file; listener cleans up on last unmount.
