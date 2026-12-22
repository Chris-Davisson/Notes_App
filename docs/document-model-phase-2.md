# Phase 2 · Moving around a note

> **Historical record.** This document describes earlier editing experiments. Reader, Wiki, Docs and Print are now read-only. See [current layouts and editing behavior](note-templates.md#choosing-a-layout).

Reader and Wiki already agreed on content after [Phase 1](document-model-phase-1.md). This phase compared their HTML and CSS in the running app, starting with figures, captions, navigation and note references. Each was checked with the keyboard, in narrow panes and by jumping to its source. Markdown stays authoritative and each view keeps its own layout.

## What the comparison found

| Area | Before | Now |
| --- | --- | --- |
| Contents | Reader used loose buttons. Wiki did not announce the current section. Focus stayed behind or returned to the start. | Both use an ordered list and `aria-current`. Choosing a section moves the focus to its heading. |
| End of a note | Reader kept the previous section current on scaled displays. | The last section is current in both. |
| Citations | Wiki buttons had no name and no way back. On a wide Reader page a citation gave no feedback. | Both are named and move to the note. Escape returns, through nested notes too. Wiki also has a ↩ button. |
| Nested citation in Wiki | It broke onto its own line. | It stays in the sentence. |
| Figure source | Every Wiki caption in a gallery opened the first image. A Wiki image without a caption opened nothing. | Each figure opens its own line. In Reader a click on the image still enlarges it. |
| Callouts and raw HTML | No source jump in Wiki. | Both views open the exact line. |
| Properties | Always opened line 1. | The title, summary, cover and each info box fact open their own line. |
| Wide tables | A Wiki table moved the whole page sideways, by 455 px in a 367 px pane. | The table scrolls by itself. |

[`navigate.ts`](../src/renderer/note-view/navigate.ts) holds the shared movement. Reader keeps margin notes, the image viewer and margin controls. Wiki keeps the info box and the footnote list. Board cards stay inert.

## Rendering cost

Median time from a key press in the lower editor to the next painted frame, on generated notes with a citation in each paragraph. The budget (`keystrokeToPaint`) is 33 ms.

| Words | Reader before | Reader now | Wiki before | Wiki now |
| --- | --- | --- | --- | --- |
| 1,000 | 19 ms | 11 ms | 12 ms | 7 ms |
| 5,000 | 34 ms | 17 ms | 24 ms | 7 ms |
| 20,000 | 98 ms | 35 ms | 54 ms | 9 ms |

- The page rebuilt before each key could paint. A page that takes longer than a frame to rebuild now waits for a 150 ms pause in typing. It catches up at once when clicked or when a key is pressed in it.
- Flex sizing measured Reader at several heights, and its container units laid out the whole note again for each. The split now has fixed grid shares.
- Parsing is about 85% of the build, 41 of 49 ms at 20,000 words.

These figures come from one Mac and the development build. They do not justify an incremental or persistent model. Reader at 20,000 words is still about 2 ms over budget, and what remains is browser layout, which such a model would not change.

## Verification

`cross-view.test.tsx` checks source lines, names and inert cards. `scripts/desktop/reading-navigation.mjs` runs the same keyboard, citation, source jump and width checks in both views. `reading-undo.mjs` caught a margin click being ignored while the page waited, which was fixed. The packaged app was not built and no screen reader was used.

## Follow-up · Adding to the margin from the keyboard

Every paragraph in Reader had a + that was a Tab stop. Now Cmd+Option+M (Ctrl+Alt+M on Windows and Linux) goes to the + of the current paragraph, and Tab moves only between links, citations and other controls. Up and Down choose another paragraph, Enter opens the dialog and Escape returns. The shortcut also works in narrow panes, which have no + to hover over. It can be changed in Settings and appears in the command palette as **Reader: Add to Margin**.

Testing it showed that focus could not return to the page while the dialog was still open after an image import. The dialog now closes first.

## Follow-up · Notes inside a removed note

Removing a side note used to leave behind any note that only it cited. Two notes citing each other both stayed. A cited note written inside the removed definition was deleted with it, although the page still used it. Removing a note inside a quote or another note could also pull the next line into it. `removeNote` now removes a definition only when the removed note led to it and nothing left in the file cites it. One undo restores everything.

## Left for later

- Tables have no `thead` in the shared Markdown renderer, which boards and Pages also use.
- A table inside a quote, list or callout can still overflow.
