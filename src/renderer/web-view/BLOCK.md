# web-view

> **Owning phase: Phase 5 (5a).** Process: renderer.

## Purpose

The Live Web View pane: a workspace `.html` page in a sandboxed frame, reloaded when its files change.

## Contract

[`src/contracts/views.ts`](../../contracts/views.ts): `LiveWebViewProps`. Talks to main through `web:mount`, `web:unmount`, `web:overlay` and `web:changed` (`src/contracts/web-sandbox.ts`).

## Behavior

- `LiveWebView.tsx`: mounts a token for the page and renders `<iframe sandbox="allow-scripts">` (`WEB_FRAME_SANDBOX`) on its URL; unmounting revokes the token. `onReady` fires on the frame's first load, or when the page cannot be shown. With `autoFocus` the frame takes focus once loaded.
- On `web:changed` for its token, a page in a visible window reloads (its `src` set again, same token); in a hidden window it reloads when the window is shown (Phase 5 decision 6). Only a pane's active tab mounts, so a page in another tab is not running.
- `overlay.ts`: one sync per buffer store. While any page is mounted it watches every buffer and, `webReloadDebounceMs` after a change, sends an unsaved buffer's text inside a mounted page's folder (the entry file alone at the workspace root) as `web:overlay`, and `null` once that buffer matches disk again or closes (decision 2). Scopes compare case-folded; main checks scope itself. Buffers already unsaved when a page mounts (`unsavedPaths`) are sent then.
- A board's HTML card renders the same `LiveWebView` at the card's size, unfocused (view-renderers' `renderPage`, Phase 5 decision 30); it mounts and unmounts with the card.
- The frame's background is `--color-web-page-bg`, a browser's white canvas in every theme, for pages that set none.

## Dependencies

buffer-store, web-sandbox (IPC), config (`webReloadDebounceMs`)

## Budget rows owned

none

## Tests

`overlay.test.ts`: dirty buffers inside a page's folder are sent, debounced, and cleared once saved; buffers outside it and clean buffers are not; a root-level page covers only its file; the last remove stops listening.
