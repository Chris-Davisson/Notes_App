# Phase 8 — Markdown View (Live Preview on the File's Own Text)

> **Status: READY.** Decisions settled 2026-12-04; built 2026-12-04, before Phase 6. See `../README.md` for rules and read order.

## Goal

Notes open in a source-first editor: the editor holds the file's own text, styled as a document, with Markdown syntax hidden everywhere except where you are editing. Every `.md` opens the same way whatever wrote it, and an edit changes exactly the characters you typed. It replaces the rich editor as the default for `.md` and `.txt`.

## Why

Notes are written by agents as often as by hand. The rich editor shows a converted copy of the file: md-bridge parses it into the editor schema and serializes edits back, so it needs the semantic gate, block-range patching, the normalization bar and held whole-file saves, and notes that fail the gate open as source with a banner (`bench/scratch/fuzz-gate.ts` still finds them). A view over the text itself needs none of that.

## Depends on

Phase 3 (panes, view rules, the command registry, theming), Phase 4 (link resolution, image URLs and the `[[` ranking in `rich-editor`), Phase 2 (the reference index behind wikilink resolution).

## Governs

- `../VISION.md` §1 goal 2 ("Never Force Raw Markdown on the Reader")
- `../VISION.md` Clarification 1 ("UI Experience", "On-Disk Format", "Why this wins")
- `../VISION.md` Clarification 3 (the view list and default view by extension)
- `../VISION.md` Clarification 8 (per-buffer undo)

## Decisions

Settled 2026-12-04.

1. **Markdown is the default view for `.md` and `.txt`.** A new view mode, `markdown`, labelled *Markdown* in the pane header. `.md` offers Markdown, Code and Rich; `.txt` offers Markdown and Code. Mod+E cycles them in that order.
2. **CodeMirror 6.** Monaco cannot hide a range, give one line a larger size, or put a widget in place of text; CodeMirror does all three with decorations, and `@lezer/markdown` parses incrementally with GitHub's extensions. The language is built from `commonmarkLanguage` with GFM and a wikilink extension, not through `markdown()`, which would bundle the HTML, CSS and JavaScript languages. The editor is its own lazy chunk, like Monaco and the rich editor.
3. **Live preview.** Headings, quotes, callouts, lists, code blocks, tables, rules and HTML are styled from the syntax tree. Block marks (`#`, `>`, bullets, task boxes, rule lines, code fences, setext underlines) show on the lines the selection touches; inline marks (emphasis, code, link destinations, wikilink brackets, escapes) show while the selection touches that element. An unfocused editor shows none. Task markers are checkboxes, bullets are dots, images that resolve show inline, and frontmatter folds into a *Properties* strip until the caret enters it. A note opened fresh starts below its frontmatter.
4. **The file is the document.** No worker, no gate, no patching: each local edit goes to `buffers.edit(..., 'user')` at once, as Code/Raw's does, and autosave writes it. New buffer text from anywhere (another view, a reload) is applied as one minimal change outside undo history, so the caret and undo survive. CRLF files stay CRLF (CodeMirror's line separator) and a BOM stays; a file with mixed line endings becomes LF on its first edit, as in Code/Raw. A read-only buffer shows Code/Raw.
5. **Cards.** Entering a note file card on a board mounts the Markdown editor (`enterCardRich` measures it). Text cards keep the rich editor (Phase 4 decision 12): their Markdown lives inside the board's JSON, where the round trip costs nothing on disk. Inert cards keep the rich editor's styles.
6. **Rich stays, switchable, for `.md`.** Until the Markdown view converts pasted HTML into Markdown (it pastes plain text), Rich stays offered for `.md`; md-bridge and the rich editor are unchanged. `.txt` no longer offers Rich, and a restored tab whose view its file no longer offers opens in the file's default view.
7. **Links and `[[`.** Mod+click opens a link, a resolved wikilink or a web or mail link exactly as the rich editor does (`rich-editor/context.ts`). Links whose workspace target is missing and broken wikilinks show as broken, ambiguous wikilinks as ambiguous; a file appearing or going re-checks them. Typing `[[` lists files with CodeMirror's completion, ranked as the rich editor ranks them (`rich-editor/link-candidates.ts`), and a choice writes `[name](./relative/path.md)`. Not offered inside code.
8. **Editing keys.** The rich editor's keys, as text edits: Mod+B, Mod+I, Mod+Shift+X and Mod+\` wrap or unwrap `**`, `*`, `~~` and `` ` ``; Mod+Alt+0–6 set a heading level; Mod+Shift+. toggles a quote; Mod+Enter ticks a checklist item or makes one; Enter continues lists and quotes and ends them on an empty item; Tab and Shift+Tab nest list items and do nothing in prose. History is CodeMirror's.
9. **Tables and checklists as text commands.** Tab and Shift+Tab move between table cells, skipping the delimiter row; Tab past the last cell adds a row. The palette's *Table:* commands (insert, add and delete rows and columns) and *Checklist: Toggle Item* act on the Markdown editor that last had focus. Only the lines a command changes are written: adding or deleting a column rewrites every row, nothing else does. Tables show as monospaced source.
10. **Look.** The rich document's type scale and colours, from tokens (`markdown-view.css`), so a note looks the same in the editor, on a card and in Rich. Code blocks are monospaced without syntax colouring.
11. **Budgets.** No new row. `openNote`, `keystrokeToPaint` and `coldStart` measure the Markdown view; `keystrokeToPaint` pauses between bursts for autosave (`autosaveDebounceMs`) instead of the rich editor's serialize debounce. The markdown-view block owns `keystrokeToPaint` and `enterCardRich`.

## Tasks

1. **Contracts:** `ViewMode` gains `markdown` (`src/contracts/view-renderers.ts`).
2. **`markdown-view` (renderer):** syntax, live preview, the editor surface on a buffer, commands, tables, `[[` completion, palette commands, styles (decisions 2–4, 7–10).
3. **Wiring:** view rules and labels, `ViewRenderer` and `preloadView`, the card editor, the restored-tab repair in `pane-layout`, the `[[` ranking moved into `rich-editor/link-candidates.ts` (decisions 1, 5–7).
4. **Probes:** the editor selectors, `keystrokeToPaint`'s pauses, `coldStart`'s restored view (decision 11).
5. **Docs.** This doc, `../VISION.md`, `../README.md`, `ARCHITECTURE.md`, the `BLOCK.md` files of markdown-view, view-renderers, rich-editor, app-shell and pane-layout.

## Performance budget rows owned

`keystrokeToPaint`, `enterCardRich` (from Phase 4). `openNote` and `coldStart` are re-verified with notes opening in the Markdown view.

## Tests

- markdown-view: what the preview hides and shows for headings, quotes, lists, tasks, emphasis, code, links, broken links, wikilinks, images, fenced code, callouts, tables, frontmatter and escapes, focused and unfocused; mark wrapping, headings, quotes and checklist toggles; table cells, rows, columns, Tab and table insertion, CRLF kept; minimal reload changes, surrogate pairs and the caret; `[[` options and the link they write.
- view-renderers: `.md` and `.txt` default to Markdown, with Rich offered for `.md` only.
- pane-layout: a restored tab's view repaired, its id kept.
- End to end on the VM: `bench/scratch/run11.mjs`.

## Done when

On the reference machine notes open in the Markdown view, `openNote`, `keystrokeToPaint`, `enterCardRich` and `coldStart` pass, and Chris has used it on his own notes.

## Progress

| Task | State |
| :--- | :--- |
| 1 Contracts | Done |
| 2 markdown-view | Done. On the VM (`run11.mjs`, 35/35): an agent note opens with its syntax hidden and is not written; a one-word edit is a one-line diff in the file's own style; undo restores the bytes; typed `##` and `**` land as typed; checkboxes, external reloads, Ctrl+click, `[[`, Mod+Alt+2, CRLF with BOM, `.txt`, a note the rich gate refuses, table Tab and palette commands, Rich and back, and an entered note card all work |
| 3 Wiring | Done. The earlier suites pass with notes in the Markdown view (`PREFER_CODE` flips Markdown too; `run4.mjs` flips notes to Rich) |
| 4 Probes | Done in code. VM A/B against the pre-Phase 8 build (2026-12-04, VM numbers are not the gate): `openNote` 112 and 117 ms against 152 and 190; `enterCardRich` 99 against 161; `coldStart` 1,236 against 1,289; `keystrokeToPaint` median 10–11 against 13 ms, p95 41–46 against 29–45 (within the VM's noise). Reference machine (the Mac from 2026-12-04): `openNote` 22.6 ms (the ungated 96 KB note 21.1 ms), `keystrokeToPaint` p95 7.1 ms (median 4.1, max 9.4), `enterCardRich` 22.9 ms, `coldStart` 400 ms; all pass, and `keystrokeToPaint` and `openNote` are inside `../VISION.md`'s original targets too |
| 5 Docs | Done |
