# Phase 5 — Live HTML/CSS/JS Sandbox, PDF View & Live Board Cards

> **Status: DONE 2026-12-04.** Owned rows pass on the reference machine with the bench board's live cards running. Task list and progress below; decisions settled 2026-11-25. 5a, 5c and 5d are built. 5b (snapshots) is dropped: live board cards replace it (decision 26). See `../README.md` for read order, precedence, and the cite-never-copy rule.

## Goal

Real web pages in the workspace: the `workspace-web://` sandbox with capability-token scope and live multi-file preview with hot-reload. PDFs in Data/Media View (5c). Live board cards: pages, PDFs, video, colored code and YouTube (5d).

## Depends on

Phase 1 (watcher for hot-reload), Phase 3 (Live Web View pane), Phase 2 (`.canvas` cards, `media-protocol`).

## Governs

- `../VISION.md` Clarification 2 (all of it — threat model, token scope, root-level rule, CSP, local-only pages, opaque origin, navigation, live board cards)
- `../VISION.md` §5 process rules 1, 2, 3, and 6
- `../VISION.md` Clarification 3, the Data/Media View's PDF viewer (5c; replaces Phase 3 decision 7)

## Decisions

Settled 2026-11-25.

1. **One host, the token in the path.** `workspace-web://page/<token>/<path>`. Every page is the same site to Chromium, so every page frame shares one renderer process, apart from the app's own (a second page adds none). Pages still cannot reach each other: a sandboxed frame's origin is unique and opaque. The cost is that root-absolute URLs (`/style.css`) do not resolve; relative ones do. Tokens are 128-bit random hex, held in main per workspace, revoked on unmount and when the workspace closes (`web:mount`, `web:unmount`).
2. **Unsaved buffers are served.** While a page is mounted, the renderer pushes the unsaved text of any open buffer in that page's folder to main (`web:overlay`, debounced by `webReloadDebounceMs`), and main serves it in place of the file until the buffer matches disk again. The preview follows typing without waiting for autosave.
3. **The handler.** Scheme privileges per Clarification 2 plus `stream`. The Range and streaming code is shared with media-protocol (`src/main/range-response.ts`). Paths are confined on the workspace path and on the real path, so a symlink in the page's folder cannot reach out. Content types come from `src/shared/mime`; an unknown type is `application/octet-stream` with `nosniff`. Every response carries the page CSP, `no-store` and `Access-Control-Allow-Origin: *`.
4. **The page CSP carries `sandbox allow-scripts`.** A page loaded as a top-level document (the snapshot engine's offscreen windows, 5b) then has the same opaque origin and no storage as a sandboxed frame. See Notes.
5. **`loadedFiles` records missing files too**, so creating a file a page asked for reloads it. A new request for the entry document starts the list again.
6. **Hot reload** listens to the change feed main already builds for the reference index (watcher changes and write-path's own writes; the watcher alone hides the app's writes). Changes are compared by what would be served now (text by content, BOM aside; streamed files by mtime and size), so a save of text already shown from an overlay does not reload again. A changed page is reported after `webReloadDebounceMs`; a page in a visible window reloads on its own token, and a page in a hidden window reloads when the window is shown. No reload loop is possible: a page cannot write files, and a missing file is only recorded.
7. **Local only.** Pages get no network: the page CSP has no `https:`, and there are no network grants. A page that loads a library from a CDN does not work; copy the library into the page's folder. Per-file network grants are a later item (Notes).
8. **No navigation out.** A frame may load a live token's page from a blank frame, and move between files of its own token; everything else is blocked (`will-frame-navigate`) and nothing is handed to the system browser. The app CSP's `frame-src` adds `http:` and `https:` only so that a link click reaches that check: Chromium blocks a navigation the parent's CSP forbids before main sees it, and the blocked frame turns into an error page in place of the page. Main still cancels every such navigation. Every permission a page asks for is denied, the clipboard included.
9. **Hotkeys inside a page.** Keys pressed in a page frame never reach the window's capture-phase dispatcher. Main's `before-input-event` matches the `keymap` (`src/shared/keymap`, shared with command-palette) when the focused frame is a page and forwards the key (`web:key`); the renderer dispatches it. Every other key stays with the page, Escape included.
10. *Superseded by decision 26 (live cards replace snapshots).* **Snapshot pool (5b).** Offscreen windows created on the first job with `offscreen: { deviceScaleFactor: snapshotMaxScale }` and muted audio; closed after `snapshotPoolIdleMs` with the queue empty, so a board at rest has no extra renderer processes. Render scale is always `snapshotMaxScale`. A page that never fires `load` is captured at `snapshotTimeoutMs`. Keys land with 5b.
11. *Superseded by decision 26 (live cards replace snapshots).* **WebP via sharp (5b)**, required on the first capture only (off `coldStart`, out of `main.cjs`), encoding off the main thread; Electron's NativeImage writes only PNG and JPEG, and its PNG export blocks main. Its prebuilt binaries are not yet verified under electron-builder; if packaging fails, the fallback is PNG through `toPNG`, which changes Clarification 2's format.
12. *Superseded by decision 26 (live cards replace snapshots).* **Cache (5b).** `snapshots/<workspace id>/<sha256 of the key>.webp` in app data, with one `index.json` recording each entry's `loadedFiles`, so a cold board checks freshness by `stat` without rendering. Served by media-protocol on a reserved host (`canvas-file://snapshot/<hash>.webp`). Evicted oldest first past `snapshotCacheMaxBytes`.
13. *Superseded by decision 26 (live cards replace snapshots).* **Queue (5b).** The board sends its HTML cards and the viewport's subset after a pan settles; main dedupes by key, renders viewport cards first, and drops a closed board's jobs. A stale or resized card keeps its old image with the stale marker until the new one lands.
14. *Superseded by decision 26 (live cards replace snapshots).* **Board lifecycle (5b).** Entered and Pinned Live cards mount the frame at the card's logical size, the size the snapshot renders at. Pinned Live is `"pinnedLive": true` on the file node (an undoable board command; canvas-format keeps unknown fields); pinned cards stay mounted while the board is open, ignoring culling. Below `lowDetailZoom` HTML cards show the placeholder, like image cards.
15. *Superseded by decision 26 (live cards replace snapshots).* **Probes (5b).** No new rows. `idleCpu`, `boardMemory` and `panZoom` run with the viewport over HTML cards, after main marks `snapshot:idle` (queue empty, pool closed). `idleCpu` also prints, ungated, today's no-board number; a cold board's viewport fill time is printed, ungated. The probe picks the viewport, so the bench board does not change.
16. **Milestones.** 5a: decisions 1–9. 5b (decisions 10–15): dropped. 5c: decisions 17–25. 5d: decisions 26–37.
17. **PDF viewer (5c).** A PDF opens in Data/Media View as a `canvas-file://` frame shown by Chromium's built-in viewer (PDFium, parsed out of the app's renderer), as StrataCanvas's `PdfBody` did. Not pdf.js, which would parse untrusted PDFs inside the app renderer, where IPC answers. The frame has no `sandbox` attribute: a sandboxed frame cannot host the viewer.
18. **Serving (5c).** media-protocol serves `application/pdf` (in `MEDIA_TYPES`) with Range, `nosniff`, `no-store` and `Content-Security-Policy: sandbox`. The viewer, its links and its download still work with that header.
19. **App CSP (5c).** `frame-src` adds `canvas-file:`. Nothing else changes; `object-src 'none'` stays.
20. **PDF frames and hotkeys (5c).** Electron runs the viewer as frames inside the app window (no separate WebContents), so decision 8's guard sees them. A frame of the app's document may load an open-workspace PDF from a blank frame or from another PDF URL (a changed file's new version); the viewer origin (`chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/`) may load under that frame or under a viewer frame. Everything else is cancelled. Decision 9's `before-input-event` forwards keymap hotkeys when the focused frame is, or is inside, a PDF frame.
21. **Links in a PDF (5c).** The viewer follows a link by navigating the app window, which `window.ts` already cancels and hands `http:`, `https:` and `mailto:` to the system through `src/main/external.ts`, as links in notes. No new path.
22. **Toolbar (5c).** Chromium's toolbar as it is: print, download (a save dialog the user drives, so the app writes nothing on its own), the ink tool. Not themed.
23. **Reload (5c).** The frame URL carries the mtime (`?v=`), so an outside change reloads the PDF; scroll and zoom reset.
24. *Superseded by decision 31.* **Board cards (5c).** PDF file cards keep the placeholder; 5b's snapshot engine renders page 1. A live viewer per card would cost a renderer process each.
25. **Probes (5c).** No new budget row. `coldStart` and `boardMemory` should not move (`main.cjs` grew about 1.5 KB).
26. **Live cards replace snapshots (5d).** HTML, PDF, video and YouTube cards render live on the board. The snapshot engine, sharp, the WebP cache, Pinned Live and the `snapshot*` config keys are dropped (decisions 10–15, 24). Boards hold a handful of live cards, not hundreds.
27. **Zoom (5d).** Live cards keep their content down to `liveCardZoom`, half of `lowDetailZoom`; below it they are plain blocks. Other cards keep `lowDetailZoom`. A live card already shown does not remount when the zoom crosses `lowDetailZoom`.
28. **Mounting (5d).** A live card mounts while it is in the culled area (viewport plus `cullingMarginPx`) and above `liveCardZoom`, and unmounts when it leaves: a page or PDF reloads and a video restarts when you come back. An entered card stays mounted wherever it is.
29. **Input (5d).** Live content runs without entering (pages animate, PDFs and videos show), but a card's frames and video take the pointer only while it is entered (double-click). Otherwise a click selects and drags the card.
30. **HTML cards (5d).** web-view's Live Web frame at the card's size (`renderPage`, supplied by view-renderers): same token, scope, CSP and hot reload. All page frames share one renderer process (decision 1).
31. **PDF cards (5d).** The 5c PDF frame at the card's size.
32. **Code cards (5d).** Ported from StrataCanvas `CodePreview.tsx`: `monaco.editor.colorize` on the first lines of the card's preview, in Code view's theme, cached by theme version, language and text (code-view's `colorizeLines`, supplied as `colorizeCode` by view-renderers). Monaco's chunk loads with the first code card; until then a card shows plain text.
33. **YouTube (5d).** A JSON Canvas link node whose URL names a YouTube video (`watch`, `youtu.be`, `shorts`, `live`, `embed`) renders as an embed from `youtube-nocookie.com`, keeping a start time (`src/shared/youtube`). No new node type: other JSON Canvas readers still see a link.
34. **Placing a video (5d).** The board toolbar's *+ Video* takes a YouTube link and adds a link node at the view's centre, twice `newCardSize`'s width and 16:9 below its header; one undoable `add` command. A link that names no video is refused with a notice.
35. **Network (5d).** The renderer's one network exception. Main's frame guard lets a frame of the app's document load `https://www.youtube-nocookie.com/embed/<id>` (from a blank frame or another embed) and lets frames inside a YouTube frame go to any `https:` URL; nothing else, and nothing is handed out. The embed frame is sandboxed `allow-scripts allow-same-origin allow-popups allow-presentation` (YouTube's own origin, never the app's); popups go to the system browser through `window.ts`. YouTube frames get the fullscreen permission and nothing else. Workspace pages stay local only (decision 7).
36. **Referer (5d).** YouTube refuses an embed request without a Referer (error 153), and a `file:` app sends none. Main sets `Referer: https://dev.davisson.notesapp/` (the app id as an https origin) on embed document requests (`session.webRequest.onBeforeSendHeaders`).
37. **Budgets (5d).** No new rows. `boardMemory` and `panZoom` run on the bench board as before, now with live page, PDF and coloured code cards (Monaco loads for the code cards).

## Notes

- Decision 4 states the sandbox twice (the frame's `sandbox` attribute and the CSP). With snapshots dropped (decision 26) no page loads as a top-level document, so the CSP's copy is defence in depth only. Keep both; revisit if a page needs a capability one allows and the other does not.
- External links in pages do nothing for now (decision 8). Opening them in the system browser needs a guard against scripted navigation loops, since Electron gives no user-gesture flag: a rate limit per frame or a prompt.
- Printing from the PDF viewer (decision 22) is not checked on the VM, which has no printer.
- Per-file network grants (decision 7) would add `https:` to a granted file's CSP, be stored in app data beside the access registry, refuse root-level pages, and name the page's folder in the prompt, since a page can read all of it.

## Before code

0. **Contracts** (`../README.md` rule 5), landed with this doc's Ready edit, `../VISION.md` where it changes, and each affected `BLOCK.md`:
   - `src/contracts/web-sandbox.ts`: the scheme, URL shape, page CSP, frame sandbox, `web:mount`, `web:unmount`, `web:overlay`, `web:changed`, `web:key`.
   - `src/contracts/views.ts`: `LiveWebViewProps` (new block `web-view`).
   - `src/contracts/command-palette.ts`: `KeyInput`; `dispatch` takes it.
   - `src/contracts/buffer-store.ts`: `unsavedPaths()` moves from the block's handle onto the contract, so a page sends buffers already unsaved when it mounts.
   - `config/behavior.json`: `webReloadDebounceMs` (with the schema and the Initial Config Values table). 5b's keys and contracts are dropped with 5b (decision 26); 5d adds `liveCardZoom` (with the schema and the Initial Config Values table), `renderPage` and `colorizeCode` on `WhiteboardViewProps`, and removes the `snapshot*` keys.

## Milestone 5a — The sandbox and Live Web View

1. **`web-sandbox`:** token map, handler, scope, page CSP, overlays, change detection (decisions 1–6).
2. **Frames:** navigation guard, permissions, hotkey forwarding; app CSP `frame-src` (decisions 8, 9).
3. **`web-view`:** the Live Web View pane: one frame per mount, reload on change, overlay sync.
4. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, `../VISION.md`, this doc's progress table.

## Milestone 5b — Snapshots and the board

Dropped (decision 26). Tasks 5–7 are not built.

## Milestone 5c — PDF view

8. **Serving and frames:** `application/pdf` in media-protocol, app CSP `frame-src`, the PDF frame rule and hotkeys (decisions 18–20).
9. **Data/Media View:** the PDF frame (decisions 17, 23).
10. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, `../VISION.md`, Phase 3 decision 7, this doc's progress table.

## Milestone 5d — Live board cards

11. **Live cards:** `liveCardZoom`, HTML, PDF and video cards, input only when entered (decisions 26–31).
12. **Coloured code cards** (decision 32).
13. **YouTube:** link-node embeds, *+ Video*, the frame guard, permissions and Referer (decisions 33–36).
14. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, `../VISION.md` (Clarification 2, goals, config table, block table), this doc's progress table.

## Performance budget rows owned

`boardMemory` and `panZoom` (the bench board with its live HTML and code cards), with whiteboard-view.

## Tests

- Scope tests: `../` past the root, encoded dots and separators, absolute paths, cross-token guesses, another page's folder, a symlink out of the folder, root-level page loading a sibling (blocked), network blocked, navigation away blocked and nothing handed out.
- Overlay and reload: unsaved text served; a save of the same text is not a change; a change marks the page once per burst; a created missing file marks it.
- PDF (5c): served with Range and sandboxed; the PDF frame rule allows the app's PDF frames and the viewer under them and blocks other files, other workspaces, PDFs inside pages and the viewer anywhere else.
- YouTube (5d): every common link form and start time; links that name no video refused; only embed URLs on the privacy-enhanced host recognized; the frame rule admits embeds from the app's document and `https:` inside the player, and nothing in pages or PDFs.

## Done when

Owned budget rows pass on `bench/` with the bench board's live cards, and scope tests pass.

## Progress

| Task | State |
| :--- | :--- |
| 0 Contracts | Done for 5a: `web-sandbox.ts`, `LiveWebViewProps`, `KeyInput`; `webReloadDebounceMs` |
| 5a.1 `web-sandbox` | Done. Range code shared with media-protocol; content types in `src/shared/mime` |
| 5a.2 Frames | Done. The app CSP's `frame-src` needed `http:` and `https:` for main's guard to see link clicks (decision 8). On the VM a second page added no renderer process |
| 5a.3 `web-view` | Done. On the VM an outside edit reloaded the page in about 220 ms, and typing in Code/Raw updated it in about 240 ms, before autosave. Buffers already unsaved when a page mounts are sent then (`unsavedPaths`) |
| 5a.4 Docs | Done |
| 5b.5–5b.7 | Dropped (decision 26) |
| 5c.8 Serving and frames | Done. The viewer loads its own frames under the PDF frame (viewer origin, then the PDF again inside it); the guard allows the viewer origin under a viewer frame. On the VM: the viewer showed in about 270 ms, an outside change reloaded it in about 110 ms, a link went to the system browser through `window.ts`, and Ctrl+P opened the palette with focus in the PDF |
| 5c.9 Data/Media View | Done |
| 5c.10 Docs | Done |
| 5d.11 Live cards | Done. On the VM a board's page, PDF, video and YouTube cards stay live at zoom 0.275 while code and text cards are blocks, the page frame is not reloaded by the zoom, and every card is a block below `liveCardZoom`. VM A/B against 5c: `boardMemory` unchanged (about 600–650 MB both); `panZoom` longest frame within the VM's noise |
| 5d.12 Coloured code cards | Done. The bench board's code cards load the Monaco chunk |
| 5d.13 YouTube | Done. On the VM the embed loaded and showed its player with the Referer set (no error 153) |
| 5d.14 Docs | Done. `src/main/snapshot-engine/` (a draft BLOCK.md only) removed |
| Reference machine after 5d | 2026-11-25: every row passes the relaxed budgets. `coldStart` 815 ms, `openNote` 75 ms (the ungated 96 KB note 186 ms), `keystrokeToPaint` p95 17.5 ms, `panZoom` 60 fps with the longest frame 36.1 ms, `enterCardRich` 115 ms, `enterCardMonaco` 48 ms, `externalChangeVisible` 83 ms, `idleCpu` 0.03%, `boardMemory` 614 MB (GPU 338 MB, one Tab process). `main.cjs` 881.7 KB |
| Probes over live cards | Built 2026-12-04. Both probes open the bench board at the viewport that fits the most live cards in one 800 × 500 screen area at zoom 0.5 (`liveCardsViewport` in `scripts/bench/probes/board-ui.ts`, read from the board, no `bench:generate`), fail if no live card mounts, and print how many did. `boardMemory` pans away and back before measuring, so it measures over the live cards. On the VM: 14 live cards mounted (11 pages, 3 PDFs). The 11 pages share one renderer process (decision 1 holds); the 3 PDFs add three processes; working set 1,179 MB against about 600–650 MB at the origin. VM numbers are not the gate (working set counts shared pages per process). Mac run 2026-12-04 (MacBook Pro, Apple silicon; not the reference machine): 14 live cards mounted; `panZoom` passes (145 fps, longest frame 34.7 ms); `boardMemory` 1,320 MB, measured as working set because Electron reports private bytes only on Windows, so every process's shared pages count again (Browser 356, app Tab 396, pages Tab 114, three PDF processes 88 to 117, GPU 88, Utility 48 MB). Reference machine (the Mac from 2026-12-04), `boardMemory` counting physical footprint: 14 live cards mounted; `boardMemory` 673 MB (Browser 232, app Tab 221, GPU 91, pages Tab 38, three PDF processes 18 to 33, Utility 8 MB), within its budget; `panZoom` 145 fps, longest frame 35.3 ms. Phase 5 is done. On footprint the PDFs cost about 25 MB each, so no cap on live PDF cards is needed |
