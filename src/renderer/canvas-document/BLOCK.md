# canvas-document

> **Process:** renderer.

## Purpose

Loads and saves JSON Canvas nodes and edges for `.canvas` and `.page` files through a shared buffer. Each document has its own spatial undo and redo stack.

## Contract

`CanvasDocument`, `CanvasCommand`, `CanvasDocumentSnapshot` in [`src/contracts/canvas.ts`](../../contracts/canvas.ts).

## Behavior

- Opens the path's buffer and parses with `src/shared/canvas-format` (`fileRefs: false`, fast parse). Empty files open as empty boards; non-JSON-Canvas or binary buffers report `invalid`; read-only (too large) buffers open `ready` with `readOnly` and refuse commands.
- Preserves the file's own object structure (`root` field order, unknown `x-*` fields, unreadable entries kept in place). Commands translate to array steps (set, insert, remove); undo applies inverse steps in reverse. Unchanged nodes keep object identity so `whiteboard-view` memoizes them.
- Commands: `add`, `move`, `resize`, `editText`, `delete` (removes connected edges), `connect` (validates both ends), `label` (edge or group; empty deletes field), `group` (inserted below everything), `replace` (same id: Extract to Note File, Locate), `style` (colors, arrowheads, curve/line styles, lock flags), and `reorder` (front/back above groups). Positions and sizes round to integers.
- `merge` collapses consecutive commands with the same key (typing in a card) into one undo step until `seal()`. New commands clear redo.
- Loading never dirties the buffer. Commands serialize with the file's original indentation, line endings, and trailing newline, emitted as one user edit per microtask. Autosave, `mtime` checks, conflicts, and History stay in `buffer-store`.
- A `reloaded` buffer or an external edit from another view reloads the board and clears undo/redo stacks.
- Each undo entry carries an estimated size. The workspace budget can trim oldest undo and then furthest redo entries while the board is open, including when the limit is lowered. `dispose` hands non-empty stacks to the shared editor undo cache, and the next document for the same path takes them back if the text has not changed.

## Dependencies

buffer-store, `src/shared/canvas-format`

## Budget rows owned

none

## Tests

`canvas-document.test.ts` (real `buffer-store` over a fake disk): load writes nothing; edits preserve tabs, CRLF, key order, `x-*` fields, and malformed nodes; unchanged nodes keep identity; every command undoes and redoes cleanly; typing merges until sealed; external changes reload and clear undo; empty/invalid/non-list/read-only cases.
