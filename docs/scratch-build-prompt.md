# Build Scratch for Notes App

Implement Scratch in this repository. Work through the editor trial and three phases below in order. Verify each phase before moving on. Preserve unrelated work in the checkout.

**Scratch is one temporary page of editable text with a private, loose margin.** A user can paste a long Airia agent prompt, comfortably rewrite it, pull out a few passages, copy the result, and walk away. Make it easier to abandon than to organize. Only **Keep** creates a workspace file.

## Before writing code

Run the existing app in a disposable local workspace. Paste the user's Airia prompt into a normal Markdown note and spend five minutes editing it in live preview. If the prompt is unavailable, ask for a redacted copy or permission to use a representative 10,000-character substitute. Do not claim a substitute was the original. Keep the prompt out of Git, logs, screenshots for distribution, and test fixtures.

Edit a heading and bold text. Move across formatting boundaries with arrows, select across paragraphs, cut and undo a list item, edit fenced JSON, and copy a passage. Record what becomes visible, what shifts, where the caret lands, and whether untouched source changes. Repeat the same exercise in Scratch at the end of phase one.

The existing preview intentionally reveals block markers on active lines and inline markers when touched. The current tests confirm this. The hands-on trial is still pending. Use the trial to decide what to reuse. Start with an opt-in CodeMirror 6 preview mode shared at the editor layer. Preserve ordinary note behavior by default. Solve editing problems here before adding the rest of Scratch.

## Phase 1 — A readable, reliable editor

### Open and resume

- Add **Toggle Scratch** to the command palette, a compact toolbar button, and an app-local shortcut. Check existing bindings on macOS and Windows, choose an unused combination, and show it in the tooltip. Support Notebook and Workspace.
- Open a resizable right panel beside the current document. Preserve the document, tabs, layout, selection, and scroll position. Focus the Scratch editor immediately. A fresh scratch is blank with a quiet placeholder. Reopening resumes the active scratch. Closing returns focus to the previous surface.
- Use existing app typography, theme tokens and accessible controls. Make resizing keyboard accessible. On narrow windows let the panel overlay the document as needed. Keep primary actions reachable without horizontal scrolling.
- Never ask for a name, location, or save decision. Keep Scratch independent of the workspace's manual save setting. Do not register it as a file tab or route Save All into a file creation flow.

### Preserve source while editing

Use the clipboard's plain text for paste. Keep the exact Markdown string authoritative. Render formatting through editor decorations. Never regenerate the whole source from HTML, a syntax tree, or a rich text serialization.

| Action | Required result |
| --- | --- |
| Paste Markdown | Headings have clear hierarchy, lists have visual markers, emphasis is styled, links show labels, and fenced code retains whitespace. |
| Click, type, select or move through formatted text | Recognized Markdown delimiters stay hidden, even on the active line. The text stays in place. |
| Edit code or literal text | Preserve literal symbols in code, escaped text, JSON, templates, and unrecognized syntax. Incomplete markup stays literal until recognized. |
| Toggle **Source** | Show the exact editable Markdown in the same panel. Switching back preserves the edits, undo history, selection and reading position. |
| Click **Copy Markdown** | Write the entire current source as plain text only, regardless of selection, view, or margin focus. Show brief success feedback only after the write succeeds. |

Make hidden delimiters navigable as atomic ranges. Test both ends of a formatted span, Backspace, Delete, Shift+Arrow, mouse selection, paste, undo, redo and IME input. No invisible cursor traps or accidental deletion of adjacent content. Disable automatic rewriting such as table tidying. Preserve line endings, indentation, trailing spaces, blank lines, Unicode and final newline status. If CodeMirror normalizes line breaks, retain enough information to reconstruct untouched portions exactly.

### Copy selections

Handle ordinary keyboard and context-menu copy from the working document in both views. Supply both clipboard formats in one operation.

- `text/plain` contains Markdown for the selected passage. Include paired hidden delimiters when the whole formatted span is selected. A partial word copies only those characters. In Source, respect exact selected offsets.
- `text/html` contains a safe formatted fragment of the same selection. Preserve applicable emphasis, lists and code. Escape raw HTML, reject unsafe URLs and avoid active content or remote resource loads. Receiving apps choose their supported format.

Never append the margin, original, metadata or comparison markup. Copying intentionally selected margin text copies just that selection. Test both clipboard payloads and paste into a plain text field and a rich editor. Report whether Teams or email was actually tested.

### Save locally

Use private app data scoped to the current workspace. Autosave promptly after edits and flush pending changes on close, workspace switch, reload and quit. Restore the main text, caret, scroll and panel width after restart. Prevent stale writes from overwriting newer edits or a different scratch. On failure, retain the live text, show a quiet retry action and keep copying available.

Capture original eligibility at the first edit now, even though Compare ships in phase three. Store the original only when the first content entry in the empty main editor is a paste. Typing first permanently disqualifies that scratch, even after undo or clearing. Margin edits do not count. Never replace the original on later pastes.

**Phase check.** Repeat the five-minute trial. Verify exact equality before editing, after toggling Source, and after restarting. Edit one sentence and verify only the intended source range changed. Verify normal notes still behave as before. Fix any marker flashes, cursor jumps, clipboard errors or data loss before continuing.

## Phase 2 — Margin, New, Recent and expiration

**Margin** opens a single loose, independently scrolling text area inside Scratch. Start collapsed. Use a subtle divider and support multiline notes, old wording, links and indented JSON. Preserve whitespace. On wide panels show both areas side by side. On narrow panels switch between the document and margin while retaining both positions. Autosave both together. No anchors, cards, or layout tools.

**New** flushes the current scratch and focuses a fresh, empty one. Keep nonempty previous work, including margin-only work, in **Recent**. Repeated New on a completely blank scratch creates no empty entries. A cleared draft with an original remains recoverable.

**Recent** is a compact dropdown, newest activity first. Show a first-line preview and last activity, with a neutral fallback for margin-only content. Selecting an entry swaps it with the active scratch, preserving each draft's original, margin, selection and scroll. Keep the list visually short with scrolling. Never silently discard unexpired work to enforce a display limit.

**Expiration** is 14 consecutive days of inactivity. Use a persisted timestamp and a testable clock. Reset activity on main or margin edits, restore, and successful user-initiated copies from Scratch. Opening the app, browsing Recent, viewing a scratch, autosaving unchanged content and background work do not extend retention.

- Remove expired entries at startup before restoring content, on workspace activation, and periodically while running. Cover inactive workspaces in cleanup. Never erase the visible scratch mid-use. If overdue, recheck when hidden or switched away. A newly opened app must not restore an expired scratch.
- Remove the body, margin, original, previews and associated cached state together. Prevent delayed writes from resurrecting deleted records. If the active scratch expires, open blank next time.
- No countdown, warning, confirmation, trash or permanent history. Exclude Scratch from workspace search, the file tree, Git, sync, Recent Operations, AI context, indexing and normal note recovery. Never log content.

**Phase check.** Switch between two scratches, restart, and verify their content remains separate. Use a fake clock to check just before and at 14 days, a margin edit, a successful copy, a passive view, an overdue open panel and startup after a long absence. Verify that no workspace file exists.

## Phase 3 — Compare, Restore and Keep

**Compare** appears only when a first-paste original exists. Show a read-only inline diff of the original and current Markdown, with clear additions and deletions. Offer **Back to editing**, **Copy original** and **Restore original**. Copy original returns the exact first paste. Restore replaces only the working text in one undoable transaction. Preserve the immutable original and margin. Opening or leaving comparison never edits the document.

**Keep** creates a regular Markdown note in Quick Notes with one click. Quick Notes is the workspace root in this repository. Use the existing safe create path. Derive a filename from the first nonblank line, strip display markup for the filename only, sanitize and bound it for both platforms, and fall back to `Scratch.md`. Resolve collisions with a numeric suffix without overwriting existing files. Disable Keep for an empty body and prevent double submission during creation.

Write only the exact current main source. Add no title, frontmatter, margin or original. Show a brief confirmation with the resulting filename. Leave Scratch active and its margin available until expiry. The kept file is independent and survives expiration. If creation fails, show the error and preserve all work for retry. No name, folder or checkbox dialog.

**Phase check.** Test first paste versus typing first, later pastes, restart, diff, restore and undo. Test invalid filenames, identical titles, failed writes and a margin containing recognizable test text. Verify the kept file appears in Quick Notes and equals the main source exactly.

## Repository integration

Read the relevant local architecture and block documentation before editing. Confirm current interfaces in the checkout.

| Area | Starting points |
| --- | --- |
| Markdown editing | `src/renderer/markdown-view/BLOCK.md`, `surface.ts`, `preview.ts`, `live-preview.ts`, `markdown-view.test.ts` |
| Panel and commands | `src/renderer/app-shell/`, `src/renderer/command-palette/`, `src/renderer/pane-layout/` |
| Local persistence | `src/main/app-data.ts`, `src/main/ipc.ts`, `src/contracts/`, `src/preload/`, `src/renderer/ipc.ts` |
| Keep | `src/renderer/app-shell/binder-model.ts`, existing note creation flow and `src/main/write-path/` |

Use a stable scratch ID, workspace scope, main source, margin, original state (pristine, typed first, or captured with exact source), last activity and view state. Track one active ID per workspace. Derive previews from stored text. Use narrow typed IPC and serialized, atomic local writes. Keep Scratch separate from file-backed editor caches. Reuse existing code where practical.

## Delivery

Add automated unit and desktop coverage using synthetic prompts. Run relevant focused tests after each phase, then run `npm run typecheck`, `npm run lint`, `npm test` and the applicable desktop and layout tests. Update user documentation with the chosen shortcut, copy behavior, Quick Notes destination and silent 14-day expiration.

Report the two editor trials, implementation summary, changed files, test results and any unverified platforms or clipboard destinations. Do not ship an editor that exposes recognized formatting markers during normal editing or rewrites untouched source.

Keep v1 to this panel. Leave out floating windows, tabs, anchored comments, attachments, AI tools, token counters, named versions, templates, organization controls and configurable retention.
