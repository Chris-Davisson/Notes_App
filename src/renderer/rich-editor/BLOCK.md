# rich-editor

> **Process:** renderer (and one Web Worker).

## Purpose

Renders converted Word and RTF documents and inline board text cards in ProseMirror. The Markdown bridge checks round trips and serializes changed blocks.

## Contract

[`src/contracts/rich-editor.ts`](../../contracts/rich-editor.ts): the text card editor's props and the worker protocol. The note view takes `ViewRendererProps` ([`view-renderers.ts`](../../contracts/view-renderers.ts)).

## How it works

A native original can mount a read-only ProseMirror preview. Formatting and document changes remain disabled until the buffer becomes editable.

- **Schema** (`schema.ts`): `md-bridge`'s `schemaSpec` and `textSchemaSpec` plus `toDOM` and paste rules, key order kept, so names, content and attributes stay identical to `md-bridge`. Links render as spans, never anchors. A test compares the two schemas.
- **Worker** (`md.worker.ts`, `worker-core.ts`, `worker-client.ts`): one shared worker. Preloading Rich or Page can start it before the first Rich view. One session per view key: `open` (document, frontmatter, definitions), `gate`, `save` of a block splice, `accept` of a held whole-file save, `sync` to new text (with its gate), `parse` for pasted Markdown, `close`. The session's blocks mirror the view's document, so a save carries only the changed top-level blocks as JSON.
- **Surface** (`surface.ts`): one `EditorView` over one text. Paints from `open`, read-only until `gate` passes, then takes focus if asked. A local transaction schedules a worker save after `richSaveDebounceMs`; `blocks`/`unchanged` results go to `onText`, while a `wholeFile` result is held (`onHeld`) until `acceptHeld` or `dismissHeld`. Blur and `close` flush. `setText` applies new text as one transaction of the changed top-level blocks with `addToHistory: false`; while a save or sync is running, new text waits, and local edits are held off during a sync. An empty document shows one empty paragraph, saved only once typed into.
- **Note view** (`RichNoteView.tsx`): the surface on a buffer (`.docx` and `.rtf` via `rich-docs`). `onText` is `buffers.edit(..., 'user')`; `reloaded` and `changed` events go to `setText`. Registers a flusher (`addFlusher`): pending while edits or a held save exist; flushing records a held whole-file save in History as unsaved text instead of writing it. A gate failure falls back to Code/Raw with a banner and is remembered for that text. Native document previews can display the read-only Rich surface. Frontmatter renders as a collapsed read-only strip. Keeps cursor and scroll per `viewKey` and registers its container with `active-format.ts` for native right-click **Format** actions.
- **Text card editor** (`RichTextEditor.tsx`): the surface on a `.canvas` board inline text node; links resolve from the board's folder and it registers with `active-format.ts`. A whole-file save is accepted at once, a trailing line break `md-bridge` adds is dropped unless the text had one, and a gate failure falls back to a spellchecked plain `<textarea>`.
- **Editing** (`commands.ts`, `tables.ts`): input rules for headings, quotes, bullet and ordered lists, `[ ]`/`[x]` checklists, fenced code, rules, and `**`/`__` bold, `*`/`_` italic, `~~` strike, `` ` `` code; keymaps for marks (Mod+B, Mod+I, Mod+Shift+X, Mod+\`), headings (Mod+Alt+0–6), quote (Mod+Shift+.), checklist toggle (Mod+Enter), hard break (Shift+Enter), lists (Enter, Tab, Shift+Tab) and history (Mod+Z, Mod+Y, Mod+Shift+Z). In a table, Tab and Shift+Tab move between cells (Tab in the last adds a row) and Enter goes down; `palette.ts` registers *Table:* insert, add and delete row and column, and *Checklist: Toggle Item* while any rich editor is mounted, acting on the one that last had focus. Markdown pasted as plain text is parsed in the worker and inserted formatted; HTML paste uses the parse rules.
- **Links** (`context.ts`, `node-views.ts`, `wiki-input.ts`): Mod+click opens a workspace target in the active pane and `http:`/`https:`/`mailto:` through `window.open`, which main hands to the system (`src/main/external.ts`). Images resolve relative to the note and show through `canvas-file://`. Wikilinks resolve by file name over the workspace's files and show resolved, ambiguous or broken. `[[` opens a fuzzy list of files with their folders, the note's folder first, and writes `[name](./relative/path.md)` through `linkText`; the ranking and link builder live in `link-candidates.ts`, shared with `markdown-view`.
- **Styles**: `rich-doc.css` defines the document's typography, shared with `whiteboard-view`'s inert note and text cards (`rich-doc--card`); `rich-editor.css` styles the editor chrome.
- **Formatting bar**: renders `view-renderers`'s `FormatToolbar` over `format.ts`'s adapter (paragraph style, headings, code block, bold, italic, strikethrough, inline code, link, bulleted/numbered/checklist lists, quote, horizontal rule, table). Each action is a ProseMirror command; the bar tracks the selection.
- **Undo across file switches**: closing a note view with undo or redo available stores its document state and history in the shared editor undo cache. The next view of the same path restores them when the parsed document is unchanged. While the note is open, undo has no step limit (`depth` set out of reach). The surface estimates its size from each local edit; past the editor undo budget, `budgetHistory` swaps in a `history({ depth })` plugin sized by `undoCutDepth` to keep about three quarters of the budget, ProseMirror cuts the oldest steps on the next edit, and the unlimited plugin returns. ProseMirror cuts only more than 20 steps at a time.
- Performance marks: `rich:open`, `rich:parsed`, `rich:mounted`, and `rich:loaded`.

## Dependencies

md-bridge (worker; schema spec in the renderer), buffer-store, conflict-bar (normalization bar), code-view (raw fallback), command-palette (fuzzy matcher, registry), media-protocol, `src/shared/references` (link resolution and text)

## Budget rows owned

None (`markdown-view` owns `keystrokeToPaint` and `enterCardRich`).

## Tests

`undo-budget.test.ts`: unlimited depth keeps every step, a swapped-in shallower plugin keeps the history and cuts the oldest steps on the next edit, and `undoCutDepth` plans no cut ProseMirror would skip.

`rich-editor.test.ts` (schema parity with `md-bridge`, worker JSON round trips, block-range patching, whole-file hold, sync transactions, `[[` candidates, link targets and wikilink resolution, table commands) and `format.test.ts` (formatting toolbar adapter and commands).
