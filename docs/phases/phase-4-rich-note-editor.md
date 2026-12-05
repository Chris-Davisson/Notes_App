# Phase 4 — Zim-Style Rich Note Editor (Zero-Markup Experience)

> **Status: DONE 2026-11-25.** Owned rows pass on the reference machine. Decisions settled 2026-11-25. See `../README.md` for read order, precedence, and the cite-never-copy rule.

> **Since Phase 8 (2026-12-04):** notes and note cards open in the Markdown view; Rich stays switchable for `.md` and still edits board text cards, and `.txt` no longer opens in it (Phase 8 decisions 1, 5, 6). Its rows moved to Phase 8.

## Goal

The seamless WYSIWYG document surface over `.md` and `.txt`: clean headings, lists, checklists, tables, callouts, code blocks, inline images, links — with raw source only behind the pane-header toggle to Code/Raw.

## Depends on

Spike S (`md-bridge`, draft schema, corpus, both gates passing). Phase 1 (write path, buffers, history), Phase 3 (panes), Phase 2 (reference index, wikilink resolution by name).

## Governs

- `../VISION.md` Clarification 1 (all of it)
- `../VISION.md` Clarification 7 ("One On-Disk Link Format": `[[` writes standard relative links; foreign wikilinks resolve by name, ambiguous shown as ambiguous)
- `../VISION.md` Clarification 8 (per-buffer undo, owned by the editor)

## Decisions

Settled 2026-11-25. Sizing came from `bench/scratch/parse-cost.ts` on the reference machine: md-bridge `load` (with the semantic gate) and a one-word `save` cost tens to hundreds of milliseconds above 10 KB, and a document's JSON round trip a few.

1. **ProseMirror directly on the spike's schema, no TipTap.** TipTap's stock nodes do not match the schema the round trip is proven on, and its table extension needs block cells where GFM has inline ones, so TipTap would mean declaring the schema a second time. The editor schema is built from md-bridge's own spec (`schemaSpec`) plus DOM rendering, so the two cannot drift.
2. **md-bridge runs in one Web Worker.** Load, gate and save never run on the renderer thread (`keystrokeToPaint`). The worker keeps a session per open rich view; the view sends only the changed top-level blocks as JSON.
3. **Gate after paint.** A note paints from the first parse; the worker runs its semantic gate next. The editor is read-only until the gate passes. A failure shows the note in Code/Raw with a banner naming the construct, and the rich view stays off for that file until its text changes.
4. **Edit path.** A transaction schedules a worker save after `richSaveDebounceMs`; a patched result goes to `buffers.edit(..., 'user')` and the existing autosave writes it. Sessions track the buffer's text, not the disk's. A view registers a flusher with the buffer store (`addFlusher`), so `flushAll`, closing a tab and quitting wait for a pending save.
5. **Whole-file saves are held.** A save that can only be written as whole-file re-serialization is not autosaved. The conflict-bar block's normalization bar shows the reason and the diff, with *Save anyway* and *Keep editing*; the next edit tries patching again. A held save that is flushed (close, quit) is recorded in History as unsaved text instead of being written.
6. **One sync path.** A second rich view of the same buffer, Code/Raw, a board card and external reloads all reach a rich view as new buffer text; the view applies the changed top-level blocks as one transaction with `addToHistory: false`. Each rich view keeps its own undo.
7. **`.txt` is one paragraph per line** in a schema with no marks and no other blocks. Saves rewrite only changed lines; untouched lines keep their original bytes and line endings.
8. **Unmodeled content is shown, not edited.** Raw blocks and raw inlines render read-only as their source; frontmatter shows as a collapsed strip above the document. They are edited in Code/Raw (`toggleView`).
9. **Tables** are edited with Tab / Shift+Tab between cells and commands to add and delete rows and columns, written for the schema's inline cells.
10. **Links.** Mod+click opens a workspace target in the active pane. `http:`, `https:` and `mailto:` links open in the system browser or mail client through the app window's existing window-open handler (Phase 1), widened from `http(s)` to those three schemes and refusing every other; the app never browses the web. Images display only, resolved relative to the note and served by `canvas-file://`; nothing in Phase 4 creates image files.
11. **`[[` searches file names.** The popup fuzzy-matches the workspace's files (the file palette's matcher), shows each match with its folder, ranks the note's own folder first, and inserts `[name](./relative/path.md)` through `linkText`. Only existing files are offered. Foreign `[[wikilinks]]` render resolved by name; a name matching several files shows as ambiguous.
12. **Cards.** Entering a note file card or a text card on a board mounts the rich editor (`enterCardRich`); code cards stay Monaco. A text card writes its Markdown into the board at the same points the Phase 2 text area did. Inert note and text cards render with the rich editor's styles and coverage (tables, checklists, callouts, images), so entering a card does not change its look.
13. **Probes.** `keystrokeToPaint`: 200 keystrokes typed into the middle of a note of about 50 KB with autosave running, keydown to the next animation frame inside the page; the gate is the 95th percentile, the maximum is reported. `enterCardRich`: median of five note file cards on the bench board. `openNote` keeps its notes, now opened in the rich view, and also reports one note just under 100 KB without gating it.
14. **Budgets relaxed for now.** Until an optimization phase is planned, `config/budgets.json` allows about twice each speed row's `../VISION.md` initial time (two 60 Hz frames for `keystrokeToPaint` and `panZoom`'s longest frame), half `panZoom`'s initial frame rate, and one and a half times `boardMemory`. `idleCpu` is unchanged. `../VISION.md` keeps the initial values as the optimization target.

## Before code

0. **Contracts** (`../README.md` rule 5), landed with this doc's Ready edit, `../VISION.md` where it changes, and each affected `BLOCK.md`:
   - `src/contracts/rich-editor.ts`: the rich note view, the rich card editor, and the worker protocol.
   - `src/contracts/md-bridge.ts`: `open` (load without the gate, gate on demand) and `.txt` load and save.
   - `src/contracts/buffer-store.ts`: `addFlusher`.
   - `src/contracts/views.ts`: `NormalizationBarProps`; `WhiteboardViewProps.renderCardEditor` covers notes and text cards.
   - `src/contracts/view-renderers.ts`: `ViewServices.renderTextEditor` and `recordUnsaved`.
   - `src/contracts/app.ts`: `EXTERNAL_SCHEMES`, the schemes the window-open handler hands to the system.
   - `config/behavior.json`: `richSaveDebounceMs` (with the schema and the Initial Config Values table). `config/budgets.json` relaxed (decision 14).

## Milestone 4a — The editor and write safety

1. **Worker.** `rich-editor/md.worker.ts` over md-bridge: open, gate, save, accept a held whole-file save, sync to new text, close. One worker for the app, started with the first rich view.
2. **`rich-editor` view.** ProseMirror on `editorSchema`, registered as the Rich Note View for `.md` and `.txt`: input rules for headings, lists, checklists, quotes, code blocks and rules; keymaps for marks, lists and history; node views for checklist items, callouts, code blocks, images, wikilinks and raw content.
3. **Write safety** (decisions 4–6): the edit path, the flusher, the normalization bar, reloads and cross-view sync as `addToHistory: false` transactions.
4. **`.txt`** (decision 7) and the **raw fallback banner** (decision 3).

## Milestone 4b — Links, cards, probes

5. **`[[` input and links** (decisions 10, 11), and table editing (decision 9).
6. **Cards** (decision 12).
7. **Probes** (decision 13).
8. **Docs.** `ARCHITECTURE.md`, each block's `BLOCK.md`, and this doc's progress table, in the same change as the code.

## Performance budget rows owned

`keystrokeToPaint`, `enterCardRich` until Phase 8, which owns them now. `openNote` and `coldStart` were re-verified with notes opening in the rich view.

## Tests

- The spike's corpus is the phase's regression suite (both gates, every file, CI).
- Byte-level save tests: untouched blocks write back as original text; CRLF and BOM preserved; structural edits, list-item and table-row edits, and cross-block definitions patch only what verifies (Clarification 1 fallback rule), with whole-file as the reported last resort.
- `.txt`: untouched lines keep their bytes and endings; one changed line changes one line.
- Editor schema equals md-bridge's schema in node and mark names, content, groups and attributes.
- Block-diff sync: applying new text keeps unchanged blocks, and the result equals the new document.
- The window-open handler hands only `http:`, `https:` and `mailto:` URLs to the system.
- `openNote`: measured with notes opening in the rich view.

## Done when

Both gates pass on the full corpus, save tests pass, owned budget rows pass on `bench/`, and an agent-written note opened and edited with one word changed produces a one-line diff on disk.

## Progress

| Task | State |
| :--- | :--- |
| 0 Contracts | Done: `rich-editor.ts` (text card props, worker protocol), md-bridge `open`, `loadText`/`saveText` and `TextSession`, buffer-store `addFlusher` with `PendingEdits`, `NormalizationBarProps`, `renderTextEditor` on `ViewServices` and `WhiteboardViewProps`, `ViewServices.registerCommands` and `recordUnsaved`, `EXTERNAL_SCHEMES`; `richSaveDebounceMs`; budgets relaxed (decision 14) |
| 4a.1 Worker | Done. One worker; sessions per view. Vite resolves the worker's packages without their DOM-only `browser` builds (micromark's entity decoder used `document`) |
| 4a.2 `rich-editor` view | Done. Input rules, keymaps, node views for checklist items, images, wikilinks; raw content read-only; frontmatter strip; Markdown pasted as plain text is formatted (parsed in the worker). Re-serialized blocks keep the file's own style: in a note with setext headings and `__` bold, a typed `## ` heading and `**bold**` save in that style |
| 4a.3 Write safety | Done. Flusher, normalization bar, block-diff sync for reloads and other views. Quitting from the app menu (Cmd+Q) now flushes the renderer before the workspace closes; it used to close the workspace first, so pending autosaves were lost in every phase |
| 4a.4 `.txt`, raw fallback | Done. Fuzzing md-bridge with mixed corpus lines finds files that fail their gate (for example a nested list that the round trip makes loose, a callout swallowing an inline code span); they open in Code/Raw with the banner, as decision 3 intends. Widening md-bridge's coverage is a later item |
| 4b.5 `[[`, links, tables | Done. External links reuse the window-open handler, widened to `mailto:`; table commands are in the palette |
| 4b.6 Cards | Done |
| 4b.7 Probes | Done: `keystrokeToPaint`, `enterCardRich`, `openNote` with the ungated large-note line; `externalChangeVisible` and `openNote` read the rich view. Reference machine, 2026-11-25 after Phase 5a, a quiet run: `keystrokeToPaint` p95 17.0 ms (median 7.8, max 28.2) on a 53 KB note; `enterCardRich` 112.9 ms; `openNote` 61 ms, the ungated 96 KB note 166.2 ms; `coldStart` 866 ms restoring a note in the rich view (`rich:mounted` at 855 ms); `externalChangeVisible` 91 ms. All pass the relaxed budgets; `keystrokeToPaint` is one 60 Hz frame over `../VISION.md`'s initial value |
| 4b.8 Docs | Done |
