# rich-editor

> **Owning phase: Phase 4.** Process: renderer (and one Web Worker).

## Purpose

The Rich Note View: a ProseMirror editor over `.md` (switchable since Phase 8, which made the Markdown view the default; Phase 8 decision 6) and board text cards, with md-bridge's round trip and block-range patching (`docs/VISION.md` Clarifications 1, 7, 8; `docs/phases/phase-4-rich-note-editor.md` decisions 1–13).

## Contract

[`src/contracts/rich-editor.ts`](../../contracts/rich-editor.ts): the text card editor's props and the worker protocol. The note view takes `ViewRendererProps` ([`view-renderers.ts`](../../contracts/view-renderers.ts)).

## How it works

- **Schema** (`schema.ts`): md-bridge's `schemaSpec` and `textSchemaSpec` plus `toDOM` and paste rules, key order kept, so names, content and attributes are md-bridge's. Links render as spans, never anchors. A test compares the two schemas.
- **Worker** (`md.worker.ts`, `worker-core.ts`, `worker-client.ts`): one per app, started with the first rich view or a restored note. One session per view key: `open` (document, frontmatter, definitions), `gate`, `save` of a block splice, `accept` of a held whole-file save, `sync` to new text (with its gate), `parse` for pasted Markdown, `close`. The session's blocks mirror the view's document, so a save carries only the changed top-level blocks as JSON.
- **Surface** (`surface.ts`): one EditorView over one text. Paints from `open`, read-only until `gate` passes, then takes focus if asked. A local transaction schedules a worker save after `richSaveDebounceMs`; `blocks`/`unchanged` results go to `onText`, a `wholeFile` result is held (`onHeld`) until `acceptHeld` or `dismissHeld`. Blur and `close` flush. `setText` applies new text as one transaction of the changed top-level blocks with `addToHistory: false`; while a save or sync is running, new text waits, and local edits are held off during a sync. An empty document shows one empty paragraph, saved only once typed into.
- **Note view** (`RichNoteView.tsx`): the surface on a buffer. `onText` is `buffers.edit(..., 'user')`; `reloaded` and `changed` events go to `setText`. It registers a flusher (`addFlusher`): pending while edits or a held save exist; flushing records a held whole-file save in History as unsaved text instead of writing it. A gate failure shows Code/Raw with a banner and is remembered for that text. Read-only buffers show Code/Raw. Frontmatter is a collapsed read-only strip. Since Phase 8 it is offered for `.md` only, not as the default, and board note cards mount markdown-view instead (Phase 8 decisions 5, 6). The tab keeps its cursor and scroll (`viewKey`).
- **Text card editor** (`RichTextEditor.tsx`): the surface on a board text node; links resolve from the board's folder. A whole-file save is accepted at once (a card holds a few lines of the board's JSON, and the user is looking at it), a trailing line break md-bridge adds is dropped unless the text had one, and a gate failure falls back to a plain text area.
- **Editing** (`commands.ts`, `tables.ts`): input rules for headings, quotes, bullet and ordered lists, `[ ]`/`[x]` checklists, fenced code, rules, and `**`/`__` bold, `*`/`_` italic, `~~` strike, `` ` `` code; keymaps for marks (Mod+B, Mod+I, Mod+Shift+X, Mod+\`), headings (Mod+Alt+0–6), quote (Mod+Shift+.), checklist toggle (Mod+Enter), hard break (Shift+Enter), lists (Enter, Tab, Shift+Tab) and history (Mod+Z, Mod+Y, Mod+Shift+Z). In a table, Tab and Shift+Tab move between cells (Tab in the last adds a row) and Enter goes down; `palette.ts` registers *Table:* insert, add and delete row and column, and *Checklist: Toggle Item* while any rich editor is mounted, acting on the one that last had focus. Markdown pasted as plain text is parsed in the worker and inserted formatted; HTML paste uses the parse rules. `.txt` gets history and plain lines only.
- **Links** (`context.ts`, `node-views.ts`, `wiki-input.ts`): Mod+click opens a workspace target in the active pane and `http:`/`https:`/`mailto:` through `window.open`, which main hands to the system (`src/main/external.ts`). Images resolve relative to the note and show through `canvas-file://`. Wikilinks resolve by file name over the workspace's files and show resolved, ambiguous or broken. `[[` opens a fuzzy list of files with their folders, the note's folder first, and writes `[name](./relative/path.md)` through `linkText`; the ranking and the link it writes are in `link-candidates.ts`, which markdown-view's `[[` completion uses too.
- **Styles**: `rich-doc.css` is the document's look, shared with whiteboard-view's inert note and text cards (`rich-doc--card`); `rich-editor.css` is the editor's chrome.
- Performance marks `rich:open`, `rich:parsed`, `rich:mounted` (the `coldStart` breakdown prints them); `rich:loaded` when a restored session's rich chunk and worker are ready.

## Dependencies

md-bridge (worker; schema spec in the renderer), buffer-store, conflict-bar (normalization bar), code-view (raw fallback), command-palette (fuzzy matcher, registry), media-protocol, `src/shared/references` (link resolution and text)

## Budget rows owned

None since Phase 8: markdown-view owns `keystrokeToPaint` and `enterCardRich`.

## Tests

`rich-editor.test.ts`: editor schema equals md-bridge's; every corpus document crosses the worker boundary as JSON; worker sessions (one-word edit gives a one-line patch in the file's style, whole-file held until accepted, sync with gate, `.txt` line saves, pasted Markdown, unknown session); sync transactions replace only changed blocks outside history and keep the cursor; splices carry only new blocks; `[[` candidates and link text; link targets (external, file, refused) and wikilink resolution; table row and column commands. End-to-end in `bench/scratch/run4.mjs`.
