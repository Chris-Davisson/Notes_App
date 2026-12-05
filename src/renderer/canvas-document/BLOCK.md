# canvas-document

> **Owning phase: Phase 2.** Process: renderer.

## Purpose

`.canvas` load and save over a buffer-store buffer, and per-canvas command-object undo (VISION Clarifications 5 and 8).

## Contract

`CanvasDocument`, `CanvasCommand`, `CanvasDocumentSnapshot` in [`src/contracts/canvas.ts`](../../contracts/canvas.ts).

## Behavior

- Opens the path's buffer and parses it with `canvas-format` (`fileRefs: false`, the fast parse). An empty file is an empty board; a file that is not JSON Canvas is `invalid`, with the parser's message; a binary buffer is `invalid`; a read-only (too large) buffer is `ready` with `readOnly`, and commands are refused.
- The model is the file's own object: `root` keeps every field in file order, and `nodes`/`edges` keep entries the app cannot read in place. A command becomes array steps (set, insert, remove) on those lists; undo runs the inverse steps in reverse. Unchanged nodes keep their object identity, so whiteboard-view memoizes on them.
- Commands: add, move, resize, editText, delete (a node's edges go with it), connect (both ends must exist), label (an edge's, or a group's; empty removes the field), group (inserted under everything), replace (same id: Extract to Note File, Locate), style (colors, arrowheads, curve/line styles, lock flags), and reorder (front/back above groups). Positions and sizes are rounded.
- `merge` joins back-to-back commands with the same key into one undo step (typing in a card); `seal()` ends the run. A new command clears redo.
- Loading never dirties the buffer. After a command the whole file is serialized with its own indentation, line endings and final newline (Phase 2 decision 5) and handed to the buffer as a user edit, once per task however many commands ran. Autosave, the `mtime` check, conflicts and history are buffer-store's, unchanged.
- A `reloaded` buffer (an external change, or Accept Disk) or a buffer text this document did not write (another editor of the same buffer) reloads the board and clears both stacks (Clarification 8).

## Dependencies

buffer-store, canvas-format

## Budget rows owned

none

## Tests

`canvas-document.test.ts` (real buffer-store over a fake disk): load writes nothing; an edit keeps tabs, CRLF, key order, `x-*` fields and malformed nodes, and a reload gives the same model; unchanged nodes keep identity; every command undoes and redoes back to the same file; typing merges until sealed; an external change reloads and clears undo; empty, invalid and non-list files; read-only boards refuse commands.
