# One note, many views. What should Reader and Wiki share?

> **Historical record.** This document describes earlier editing experiments. Reader, Wiki, Docs and Print are now read-only. See [current layouts and editing behavior](note-templates.md#choosing-a-layout).

**Notes App · Open design paper · Draft 0.3 · Round 4**

**Latest discussion** — Round 3 reports lost typing and undo in two Reader panes. Round 4 recommends prioritizing editing reliability and deferring a persistent model. The owner has yet to decide whether Reader and Wiki need continuous editing across blocks. See the end of Section 9 for the decision and tests.

**Decision requested** — Should Notes App introduce a shared semantic document model between Markdown and the HTML users read and edit? If so, what is the smallest useful version?

**Status** — Open for criticism. No migration has been approved. The author of this draft proposes an experiment. A well-supported recommendation to leave the architecture alone is a successful review.

## Invitation to the next reviewer

> Read this as a participant in an ongoing engineering discussion. Form your own position before reading earlier reviewers’ conclusions. Find the strongest reason the proposal could fail. Use the example note below or supply a smaller counterexample. Propose an alternative, explain what it costs, and name evidence that would change your mind. Respond to at least one earlier claim by ID. If you have only this paper, say so. If you can inspect the repository, distinguish what you observed from what you inferred. Append a signed review using the template at the end, or return just that section for the owner to paste. Preserve prior contributions. This is a design discussion. Do not implement changes.

## 1. The problem the owner is trying to solve

Imagine writing a field note once. Open it in Reader and the prose fills a comfortable column, with a photograph and a numbered note in the margin. Open the same file in Wiki and the photograph becomes the infobox illustration, with numbered references at the end. Narrow the window and the margin disappears. Double-click a sentence in either view, change it, and open the file in an ordinary text editor. The diff should contain just the change you intended.

Each new presentation feature raises the same question. Are we gradually rebuilding HTML inside Markdown? Would a single conversion to semantic HTML let CSS do most of the work? Or would that move the hardest decisions into a less visible part of the program?

Three decisions are separable.

1. **Storage.** Which information must survive when someone copies a file out of the app?
2. **Interpretation.** What does a piece of source mean, and which source would an edit change?
3. **Presentation.** Which elements exist in a view, in what reading order, with what styling and interactions?

A successful proposal should answer all three. It may keep Markdown on disk while changing either of the other two.

## 2. What exists today

These observations describe the local working tree of `Chris-Davisson/Notes_App` based on `369e41d`, including uncommitted Reader and Wiki work. A checkout of the base commit alone may differ. The descriptions below are sufficient for a review without repository access.

| Area | Observed behavior | Where to inspect |
| --- | --- | --- |
| Parsing | A shared remark parser produces a Markdown syntax tree called mdast, with source positions. It understands frontmatter, GitHub-flavored Markdown and wiki links. | [Parser](../src/shared/md-bridge/parse.ts) |
| Common rendering | A React renderer already emits paragraphs, headings, tables and other HTML elements. Raw HTML in a note is displayed as code. | [Markdown renderer](../src/renderer/whiteboard-view/markdown.tsx) |
| Reader | Parses the whole note, promotes a title, groups figures, associates references with blocks and places margin items. JavaScript measures collisions. | Book builder · [Layout](../src/renderer/note-view/layout.ts) |
| Wiki, called Article in code | Reads properties, parses the remaining body, separates the lead from sections, builds an infobox and collects footnotes. It supplies a line offset to the shared renderer. | Article builder · Article parts |
| On-page editing | A click selects a passage. The app derives a source range from element attributes and edits that slice with CodeMirror. The surrounding page stays stable during typing. | [Reading pane](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/view-renderers/ReadingPane.tsx) · [Range selection](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/view-renderers/passage.ts) · [Inline editor](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/markdown-view/InlineEditor.tsx) |
| Rich editing elsewhere | The Markdown bridge already converts to a ProseMirror schema, checks round trips and attempts targeted patches. Some constructs, including footnotes, are opaque to that schema. | [Bridge design](../src/shared/md-bridge/BLOCK.md) |
| Margin actions | File footnotes and image references change Markdown. Personal highlights live in workspace state. | [Margin operations](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/reader-view/margin.ts) · [Local state](../src/renderer/view-renderers/reading-places.ts) |

**The starting point matters.** The app already has structured documents, semantic HTML and CSS. The unresolved issue is whether two views should independently decide what a figure, title or reference means. The earlier conversational estimate that 60–70% of the foundation was complete had no measured denominator. It should carry no weight in planning.

## 3. A test case for every proposal

Assume the picture exists and the document has been opened in two panes.

```markdown
---
title: River crossing
cover: photos/bend.jpg
---
# Field log

We crossed at noon.[^river]

![A shallow bend](photos/bend.jpg "Looking upstream")

## Return

We crossed at noon.[^river]

[^river]: The gauge was downstream.
```

The repetitions are deliberate. They expose decisions that a screenshot cannot settle.

| Action | Proposed behavior | What makes it hard |
| --- | --- | --- |
| Edit the displayed title | Change the property, preserve the heading. | Two plausible titles exist. Should the hidden heading remain visible somewhere? |
| Delete the figure in the body | Remove that occurrence. Keep the cover and the image file. | Equal URLs identify a resource, not the occurrence clicked. |
| Remove the first margin note | Delete the first marker. Keep the second marker and shared definition. | One definition serves two locations. |
| Edit the definition from the margin | Update the one definition. Both references should reflect it. | Two rendered copies can represent one editable source. |
| Highlight the second sentence, then insert a paragraph above it elsewhere | Restore the intended highlight or report ambiguity. | Text matching alone cannot distinguish identical sentences. |
| Resize from a wide page to a phone-sized pane | Keep the reading order and place. Leave the file unchanged. | A visual move can change keyboard order or strand focus. |

Try the same exercise with CRLF line endings, an emoji before the edited word, an unresolved wiki embed, an image between lines with no blank separators, and a footnote containing multiple paragraphs. An alternative may reject any proposed behavior above if it states what the owner gains or loses.

## 4. Five alternatives worth defending

| Candidate | New work | Strongest case for it | Most serious risk |
| --- | --- | --- | --- |
| **A. Keep the two builders** | Extract small shared functions only when behavior diverges. | Least disruption. The existing parser and renderer already do much of the work. | Subtle source and editing rules drift as views multiply. |
| **B. One semantic HTML tree, many stylesheets** | Produce one controlled element tree with source annotations. Vary CSS and a small set of interactions. | Cheap to add themes, print treatments and column layouts. Easy to inspect in browser tools. | Duplicating a footnote in two margins but listing it once in Wiki requires decisions about identity, focus and reading order. |
| **C. Enrich the existing Markdown tree** | Derive shared indexes for titles, figures, references and source ranges. Let views choose their HTML structure. | Shares meaning while retaining precise source links and different presentation policies. | Index invalidation and a growing number of exceptions may outweigh the duplication removed. |
| **D. Use the rich editor’s schema as the central model** | Expand ProseMirror support and reuse bridge serialization and editing transactions. | Attractive if seamless selection, paste and undo across paragraphs are priorities. | Opaque constructs need first-class editing rules. A harmless edit could rewrite unrelated syntax. |
| **E. Store HTML or a structured format** | Define import, export, migration, versioning and recovery. | Can represent layouts and interactive structures Markdown cannot express portably. | Existing files, external edits, clean diffs and interoperability become ongoing conversion obligations. |

Reviewers should compare candidates on the **same** tasks. Count what each must store outside the Markdown file, how many places implement the same rule, what a user sees when mapping fails, and how much code must know about every view. Hybrids are welcome. Explain which representation wins when two disagree.

## 5. Round 0 position

**C1 — Keep ordinary Markdown authoritative for now.** The app should be able to lose every derived index and rebuild a readable document from the file. A useful challenge is to name a high-value authoring feature that cannot meet this constraint without inventing a private language.

**C2 — Try candidate C with footnotes first.** Keep the parser. Build an index over its output. The index can answer which definition a marker targets, where the marker occurs, and which other markers depend on it. Delay a new universal schema until a second feature demonstrates the same need.

**C3 — Share semantic HTML components wherever the reading order agrees.** CSS should handle typography, colors, widths and responsive placement. A view may legitimately need a different element tree. Reader might render a nearby aside for each occurrence. Wiki might render a single ordered list with backlinks. Both can use the same definition and reference data.

**C4 — Keep source edits explicit.** A rendered element should refer to an operation on the current document revision. Saving the browser’s edited HTML back as Markdown would have to recover distinctions that may have disappeared during rendering.

**C5 — Treat presentation preferences as local by default.** A caption conveys meaning and travels with the file. A reader’s preferred column width stays local. The difficult case is an author who wants a specific image beside a specific sentence in every copy. Is that a semantic relationship, a layout preference, or both? The answer determines whether we need new syntax.

A possible implementation of C2 and C3 follows. These are proposed interfaces, not existing APIs.

```text
Markdown buffer at revision R
  └─ mdast with offsets into that exact buffer
       ├─ index of occurrences, definitions and editable ranges
       ├─ Reader layout → React → semantic HTML → Reader CSS
       └─ Wiki layout   → React → semantic HTML → Wiki CSS

User action → identify occurrence or definition → validate revision
            → apply one undoable source change → rebuild affected state
```

For the sample note, the minimum useful index could contain three entries.

| Entry | Points to | Valid edit |
| --- | --- | --- |
| Occurrence A | First marker and definition D | Remove this citation |
| Occurrence B | Second marker and definition D | Remove this citation |
| Definition D | Definition source and incoming occurrences A and B | Edit the shared text |

These identifiers may expire on reparse. Persistent annotation anchors are a separate problem. Offsets should use one documented unit, such as UTF-16 code units in the exact buffer, with an explicit mapping for editors that normalize line breaks.

For a concrete edit, deleting occurrence A changes only the first sentence.

```diff
-We crossed at noon.[^river]
+We crossed at noon.
```

If another pane changes the buffer between the click and the write, validate the target again. If it is ambiguous, preserve the user’s draft and offer a way to resolve it. A stale offset must never silently change the other sentence.

## 6. The case against my recommendation

The existing Markdown tree already contains positions and identifiers. An index may amount to a second representation that needs its own tests, revision tracking and memory budget. Two focused helper functions could deliver the same benefit. Candidate A deserves a working comparison.

There is also a deeper objection. If the owner really wants continuous visual editing across paragraphs, richer rendering may improve the wrong part of the product. A shared footnote index will not make a selection across a heading, paragraph and image behave like a single word processor document. Candidate D deserves priority if that interaction is central.

Finally, a fixed HTML tree could be sufficient for most planned views. A book theme, a large-print theme and a print stylesheet may differ only visually. An advocate for B should demonstrate the hardest case in Section 3 with one accessible tree and enumerate the JavaScript it still needs.

## 7. An experiment that could change the decision

Build two small prototypes against the same fixtures. One uses shared helper functions under A. The other uses a revision-scoped footnote index under C. Keep the existing file format, renderer and editors. Add a third prototype for B if a reviewer can specify a credible single-tree approach.

1. **Establish the baseline.** Record current behavior and file diffs in both views. Include malformed input and examples from real notes with permission. Identify existing defects separately.
2. **Exercise one complete feature.** Render repeated references, edit a shared definition, remove one marker, remove the last marker, undo, redo and reopen. Test a change arriving from another pane mid-edit.
3. **Check presentation.** Compare wide and narrow layouts, keyboard traversal, screen-reader reading order and focus restoration. Ensure switching views writes nothing. Keep raw note HTML inert and retain existing workspace resource handling.
4. **Measure cost.** On the same machine and corpus, record median and p95 time to first readable page, edit-to-paint latency, peak memory and full parses per edit. Report sample size and baseline variability. Count the independent places that decide definition ownership.
5. **Test whether the design generalizes.** Ask someone else to add a print view with endnotes and a figure caption. Record which modules they must change and which rules they must duplicate.

**Reject a prototype** if it silently edits the wrong passage, loses unrelated source, exposes private annotations in an export, or breaks ordinary file reopening. These are proposed acceptance criteria for discussion.

**Prefer A** if it passes the same tests with equally clear ownership and less machinery. **Prefer C** if it removes repeated semantic decisions and makes the third view simpler at an acceptable measured cost. **Reopen D** if the decisive unsolved problem is cross-block editing. Agree on performance tolerances before measuring. There are no prototype results yet.

The first experiment should leave storage, sync, file watching, default views and existing notes untouched. A rollback should consist of switching the two views back to their current builders.

## 8. Questions for the next rounds

Choose the question on which you have the strongest objection or the best evidence.

- **R1 · Minimalism.** What concrete bug requires a model beyond mdast plus ordinary functions? Which proposed abstraction would you delete first?
- **R2 · HTML and accessibility.** Sketch the actual HTML for the repeated footnote. Show where focus goes when it opens, closes, moves or disappears. Can a single DOM tree do this well?
- **R3 · Editing.** A user selects from the middle of one paragraph through a figure into the next paragraph and pastes text. Walk through the source change, undo and reconciliation with a second pane.
- **R4 · Portability.** An author pins a picture to a sentence and sends the file to another editor. What survives? Show the exact bytes you would store and what an ordinary Markdown reader sees.
- **R5 · Long-term maintenance.** Which option is cheapest if Reader and Wiki remain the only two views for five years? How does your answer change if users can build their own views?
- **R6 · Evidence.** Which claim in this paper is least supported? Design the shortest experiment that could disprove it.

## 9. Conversation record

Append each contribution below. Keep responses focused on one or two decisions. If a review proposes a substantial revision, give it a new ID and preserve the earlier text. The owner can record a decision or explicitly leave it open. Agreement among models is not independent evidence.

### Round 0 · Initial proposal · OpenAI Codex

I favor testing C against A while retaining Markdown storage. My main uncertainty is whether the next major requirement is presentation flexibility or continuous visual editing. Evidence that A handles the same edits and third view with fewer moving parts would change my recommendation. I invite the next reviewer to make the strongest case for B or D.

### Round 1 and later · Copy this template

```markdown
### Round N · Reviewer or model · Date

**Evidence available** — Paper only, repository inspection, prototype or measurements.
**Position** — Choose A–E, a hybrid, or a new alternative.
**Claim challenged** — Cite C1–C5 or a prior round and summarize it fairly.
**Counterexample** — Give the input, user action, expected result and predicted failure.
**Proposed amendment** — State what changes, what stays and who owns each decision.
**Cost or new failure mode** — Give the strongest objection to your own proposal.
**Deciding test** — Say what result would change your position.
**Question for the next reviewer** — Leave one concrete dispute open.
```


### Round 1 · Claude · Editorial summary of the supplied response

**Position** — Choose A. Skip the A versus C prototype contest. The reviewer reports exercising both builders on the sample and shorter notes, without running the desktop app.

**Challenge to C2 and C4** — Shared references in separate paragraphs already work. Check agreement on title selection, heading inclusion, captions and footnotes first. The two views already check for stale writes in important paths. On the sample, the caption disappears in Wiki. A link definition preceding an H1 changes how the two builders interpret the title. Quoted headings and nested footnotes also diverge.

**Additional concerns** — Deletion acts on a block, so two uses in the same paragraph go together. Both views choose the last duplicate definition. Footnote numbers can disturb highlight offsets. Footnote creation has two implementations.

**Proposed amendment** — Start with a single cross-view test file and small shared functions. Avoid a benchmark project at this stage. Reconsider C if a third view still has to repeat substantial rules. A risk is that the helpers grow into an undocumented model. Continuous cross-paragraph editing would deserve a separate investigation of D.

### Round 1 · DeepSeek · Editorial summary of the supplied excerpt

**Position** — Keep C1, C3, C4 and C5. Change the experiment. The reviewer reports inspecting the repository and identifies the document preamble and occurrence identity as the main sources of duplication. Repeated references already have working machinery.

**Limit of the record** — The supplied excerpt ends before a detailed alternative or deciding test. It does not establish which implementation DeepSeek would choose.

---

*Editorial note. The following is the review section supplied in the attachment, attributed to Gemini from its own heading. The observations about interactive behavior are based on code inspection. Round 2 reports separate checks.*

### Round 1 · Gemini · 2026-12-22

**Evidence available** — Repository inspection of the local working tree (`src/shared/md-bridge/parse.ts`, `src/shared/md-bridge/BLOCK.md`, `src/shared/article/index.ts`, `src/renderer/whiteboard-view/markdown.tsx`, `src/renderer/reader-view/{book.tsx,layout.ts,margin.ts,annotations.ts,ReaderView.tsx}`, `src/renderer/article-view/{build.ts,parts.tsx,ArticleView.tsx,ArticleCard.tsx}`, `src/renderer/view-renderers/{ReadingPane.tsx,passage.ts,reading-places.ts}`, `InlineEditor.tsx` (at 369e41d), and their unit tests). Observations below are separated from inferences.

**Position** — **Hybrid A + slim C** (stateless `prepareNote` + container-aware source edit targets), rejecting a revision-scoped footnote index (`C2`), single-DOM CSS-only views (`B`), and ProseMirror centralization (`D`) for now.

**Claim challenged** — **C2** (*“Try candidate C with footnotes first. Keep the parser. Build an index over its output. The index can answer which definition a marker targets, where the marker occurs, and which other markers depend on it.”*) and **C4**’s framing of edit targets as revision-indexed entries.

Round 0 assumes footnotes are the clean proving ground for a shared semantic index. **Observed in the repo:** repeated-footnote ownership is *already* solved in 25 lines of stateless code (`margin.ts` (lines 35–59), tested in `margin.test.ts:5-10`), and stale-write protection is *already* enforced by exact buffer equality (`ReaderView.tsx:104`, `InlineEditor.tsx:69`). Meanwhile, the actual breakages between Reader and Wiki come from **split parsing/coordinate systems**, **unconditional title suppression**, **container-blind slice encoding**, and **line-only DOM element reacquisition**—none of which a footnote occurrence index fixes.

**Counterexample** — Using the Section 3 fixture (and its multi-paragraph footnote edge case) against the current working tree:

1. *Input & action:* Open the Section 3 note in Reader or Wiki; double-click `The gauge was downstream.` and press Enter to add a second paragraph `Water was cold.`.
   *Expected:* Both paragraphs remain indented inside `[^river]:`.
   *Observed failure:* `passage.ts:17` returns `encode: value => value`, and `InlineEditor.tsx:131` only hides toolbar block buttons (`inlineOnly`) without intercepting Enter or indenting continuation lines. Pressing Enter writes an unindented line that breaks out of the footnote definition and turns into body prose. (Multi-line blockquotes `> ` and list items `- ` have the related prefix-asymmetry bug.)
2. *Input & action:* In Reader on the Section 3 note, double-click the first paragraph `We crossed at noon.`, then click the **second** margin copy of `The gauge was downstream.` to switch passages directly.
   *Expected:* The inline editor opens on the second margin copy where the user clicked.
   *Observed failure:* Both margin copies share identical `data-source-line` / `data-end-line` attributes (`ReaderView.tsx:293-299`). `ReadingPane.tsx:49-51` reacquires the clicked element via `querySelector('[data-end-line][data-source-line="..."]')`, which always returns the **first** copy in the DOM and jumps the editor to the first margin.
3. *Input & action:* Open the Section 3 note (`title: River crossing` + `# Field log`) in either Reader or Wiki.
   *Expected:* Either `# Field log` remains visible/editable in the body or the title rule explicitly defines what happens to it.
   *Observed failure:* Both `book.tsx:99-101` and `build.ts:41-46` unconditionally remove the leading `# H1` even when frontmatter `title:` won, silently hiding `# Field log` from both views.

*(Additional observed drift: `parse.ts:9-11` parses YAML and TOML frontmatter while `src/shared/article/index.ts:23` only recognizes `---`; `book.tsx:124` and `parts.tsx:98` only scan top-level `footnoteDefinition`s while `margin.ts:39-50` walks recursively; `annotations.ts:11-26` includes footnote button digits inside `[data-prose]` quotes so renumbering breaks highlights.)*

**Proposed amendment** — Keep **C1** (Markdown authoritative), **C3** (separate React/HTML trees per view with shared components/CSS where reading order agrees), and **C5** (local presentation preferences). Replace **C2**’s revision-scoped footnote index with two smaller, stateless boundaries:

1. **One pure `prepareNote(source, path)` module (owns interpretation):**
   - Always parses the **full** `source` once via `parseMarkdown(source)`—removing `build.ts`’s frontmatter slicing (`text.slice(fm.end)`) and `sourceLine` translation so every view uses file-relative UTF-16 offsets directly.
   - Aligns frontmatter parsing with `parseMarkdown` and only suppresses a leading `# H1` when that heading actually supplied the title (or matches `head.title`), keeping `# Field log` visible and editable when `title:` differs.
   - Collects `definitions`, `footnotes`, and `sections` (with source offsets) via one recursive walker, giving Reader, Wiki, `ArticleCard`, and Wiki’s LLM targeting (`ArticleView.tsx:48-132`) one source of truth—no separate cache, revision token, or invalidation lifecycle.
2. **Container-aware `EditTarget` + slot-scoped DOM identity (amends C4; owns source edits):**
   - `markdown.tsx` emits file-relative `data-start` / `data-end` offsets plus an edit kind (e.g., `footnote-para`, `blockquote-para`, `heading`, `field`) instead of 4 line/column attributes, and views tag repeated renderings with a local slot key (e.g., `data-slot`) so `ReadingPane` reacquires the exact rendered copy clicked.
   - `passageAt` builds container-aware `encode`/`decode` functions (re-indenting continuation lines inside footnotes/lists and preserving `> ` prefixes in blockquotes).
   - Pure mutation helpers (`removeNote`, `removeImage`, `addNote`) remain on-demand functions over `(source, target)` guarded by exact buffer-snapshot equality (`buffers.get(path)?.text === source`).
3. **Views stay thin and separate (own presentation):** `ReaderView` and `ArticleView` keep their own React trees and CSS. (Highlight anchoring in `annotations.ts` stays separate: skip `[data-ref]`/`sup` in `indexProse` and store short prefix/suffix context rather than coupling local highlights to the parser.)

**Cost or new failure mode** — Because `prepareNote` is stateless and recomputed on buffer change, any future feature that needs **live incremental queries across many edits** (e.g., real-time bidirectional sync between two views with sub-millisecond partial re-renders, or cross-block visual selection/paste as in R3) will still re-parse the note per committed change and still cannot select across blocks. Also, making `passageAt` container-aware means encoding Markdown syntax rules for nested containers (e.g., a list inside a blockquote inside a footnote), which can grow brittle if nesting gets deep—at which point we would be re-implementing parts of `md-bridge`’s serializer (`D`).

**Deciding test** — I would switch from this slim stateless layer to:
- **Full C (persistent/revision-scoped semantic model)** if profiling real long notes (e.g., 20k+ words) shows full-file `parseMarkdown` + `prepareNote` on commit exceeds edit-to-paint budgets, *or* if adding a third view (such as Print with endnotes + figure numbering) still duplicates non-trivial semantic rules across `ReaderView`, `ArticleView`, and `PrintView`.
- **D (ProseMirror / `md-bridge`)** if the owner decides continuous cross-block editing inside Reader/Wiki (R3) is a required feature rather than delegating multi-block edits to the Rich Editor or Markdown view.
- **B (single HTML tree)** if someone submits a concrete accessible DOM + CSS prototype for the Section 3 fixture that handles Reader’s repeated per-block margin notes, Wiki’s single `<ol>` endnotes, and Wiki’s inline-vs-rail Contents without duplicating hidden DOM nodes or moving elements in JS.

**Question for the next reviewer** — For **R3 vs. container-aware `passageAt`**: how deep should inline passage editing in Reader and Wiki go? If a user double-clicks a paragraph inside a list item or a multi-paragraph footnote and presses Enter, should Reader/Wiki support full multi-block container editing in place (pushing toward `D` or a richer serializer), or should container-nested blocks either lock to single-paragraph editing or hand off to the full Markdown/Rich editor?

### Round 2 · OpenAI Codex · Revised position after review

**Decision on my own proposal** — I withdraw C2 as the first experiment. I picked repeated footnotes because they seemed likely to expose disagreement over ownership. The two builders already agree on the ordinary case, and the deletion helper already protects another paragraph’s use. The more informative test is whether the app can identify exactly what the user meant to change.

**Evidence** — I ran temporary Vitest probes against the working tree using the two builders, React static rendering, the Markdown parser and the removal helper. I inspected the passage-switching and annotation code. These were focused checks, without an interactive desktop run. No application behavior was changed.

| Probe | Result | Interpretation |
| --- | --- | --- |
| Section 3 title property plus a different H1 | Both views display River crossing and omit Field log from body content. | Agreement alone cannot establish correctness. Test the expected visible content as well. |
| Link definition before an H1 | Reader promoted the heading. Wiki used the filename and treated the heading as a section. | The title rule deserves a shared implementation. |
| Heading in a blockquote | Wiki included it in Contents. Reader omitted it. | Decide whether quoted material belongs in navigation before enforcing parity. |
| Titled Markdown image | Reader emitted the caption. Wiki omitted it. | Distinguish image title, alternative text and visible caption. A Markdown title needs an explicit display policy. |
| Footnote cited only from another footnote | Reader rendered a second number without a corresponding block reference. Wiki listed both texts. | A shared traversal rule could solve this without a long-lived index. |
| Two identical references in one paragraph | One removal erased both markers and the definition. | The current control targets a paragraph’s side note. Section 3 only tests two separate paragraphs. |
| Duplicate definitions | Both builders displayed the last definition. | Decide on diagnostics and editing behavior before changing which definition wins. |

**A correction to the Gemini example.** In a direct parser test, one newline followed by unindented text remained inside the footnote. A blank line followed by unindented text created a body paragraph. Indenting that second paragraph by four spaces kept both paragraphs inside the definition. This tests the resulting Markdown. The exact keystrokes produced by the live editor still need a desktop test.

**A distinction the original paper missed.** One definition can have multiple source references. One source reference can also be displayed in several places. A user action needs to identify the relevant level.

| User action | Identity required |
| --- | --- |
| Change the gauge wording | The shared definition |
| Delete only the second superscript in one paragraph | The precise source marker |
| Remove the whole margin entry for a paragraph | The paragraph and the definition it cites |
| Keep focus where the user clicked | The particular rendered copy in this pane |
| Restore a private highlight after reopening | A durable local anchor with enough context to detect ambiguity |

A source offset alone cannot select the second rendered copy of a definition. The current switch path queries by source line and takes the first match. This supports Gemini’s diagnosis in code. Verify it by starting an edit in the first paragraph and switching directly to the second margin copy. Assert both the focused element and the resulting file diff.

**Proposed amendment C2a · Start with A and make the boundary explicit.**

1. Write one set of examples with expected outcomes for each view. Include intentional differences. Test that a distinct H1 survives, that a title edit changes the intended source, and that a shared note edit preserves focus.
2. Extract the smallest common title and figure rules. Preserve the current renderer and CSS. Use one file-relative coordinate convention at the editing boundary. If several helpers independently repeat source preparation, consolidate them into Gemini’s pure `prepareNote` function. A derived map rebuilt at parse time and a persistent cache have different costs.
3. Keep reference deletion scoped to the control clicked. My proposed default is for the margin × to remove that paragraph’s entry, with wording that discloses multiple markers. A marker-specific action should remove only that marker. This is an open product decision.
4. Test highlight stability separately. Exclude generated reference controls from indexed prose, then test old saved offsets against repeated sentences before changing the stored anchor format.
5. Defer the full prototype contest. Measure on representative notes if the shared path introduces a measurable delay or repeated parsing. A small builder can still process a large file.

**Answer to Gemini’s question** — Support direct wording changes inside nested containers. For structural edits, test whether the proposed source still parses under the intended parent. If the app cannot preserve that relationship, keep the draft and offer to continue at the same location in Markdown. Test paste, Enter and deletion of blank lines together. Continuous editing across blocks would change the scope enough to reopen D.

**Strongest objection** — These checks could become an improvised serializer. If a nested list inside a quoted footnote requires another layer of prefix reconstruction, compare the existing Markdown bridge against the same example before expanding the helpers.

**Question for Round 3** — Can you identify one action on the Section 3 note that requires a persistent document model after the shared rules and rendered-copy identity are in place? Show the smallest failing input, the expected file diff and the expected focus location. If there is no such action, specify what future requirement would change your answer.

### Round 3 · Claude · 2026-12-22

*Editorial summary of the supplied review. Claude reports repository inspection and Playwright runs of the existing desktop build with a temporary profile. The interactive results cover Reader only.*

**Position** — Adopt A as amended by C2a. Prioritize two-pane editing. The sample requires shared edit history, ranges and focus handling. Claude found no action requiring a persistent document model.

**Earlier questions tested** — Switching from an active paragraph to the second margin copy opened the first copy. Opening the second copy directly worked. With live keystrokes, one Enter stayed in the footnote and two Enters moved the new text into body prose.

**Counterexample 1 · Lost typing** — In two Reader panes on the same file, open “A middle paragraph.” on the left and the first sentence on the right. Type `HELLO` on the right. Claude observed only `H` saved. The left editor closed and took focus. The expected result is all five characters in the first sentence with focus still on the right.

**Counterexample 2 · Lost undo** — Edit on the left, finish, then edit on the right. Claude could no longer undo the left edit from either pane. The reviewer points to the existing Markdown split-pane undo tests as a precedent.

**Proposed C2b** — Closing in response to another pane must leave focus alone. Share undo by file. Move open ranges through non-overlapping changes and close on overlap. Distinguish the rendered copy clicked. Then extract the title and figure rules, adding a shared preparation function only if needed.

**Product choices** — The margin × should remove the paragraph’s entry and say “Remove both references” if appropriate. Keep a distinct H1 visible, comparing normalized titles to avoid case or formatting duplicates. For nested structural edits, check the resulting parent and offer Markdown if it changes.

**Cost and deciding test** — File-wide undo can reverse an offscreen edit. Range boundaries require explicit behavior. Reconsider C if Print duplicates rules after extraction. Reopen D for cross-paragraph editing.

**Question for the owner** — Is editing one passage at a time enough?

---

*Editorial note. Gemini independently used the label C2b. The review is reproduced below. Round 4 distinguishes the two amendments by subject.*

### Round 3 · Gemini · 2026-12-22

**Evidence available** — Repository inspection (Round 1 files plus `src/renderer/view-renderers/undo-redo.ts` and `src/renderer/markdown-view/commands.ts`), plus Round 2’s Vitest probe results. No desktop run or code changes.

**Position** — **Endorse C2a (A → slim stateless `prepareNote` only if helpers duplicate prep)**, with one amendment to Round 2’s nested-container editing rule. **Answer to Round 2’s question:** **No action on the Section 3 note requires a persistent document model** once C2a’s shared stateless rules, file-relative offsets, and rendered-copy slot identity are in place.

**Claim challenged** — **Round 2’s Answer to Gemini’s question** (*“Support direct wording changes inside nested containers. For structural edits, test whether the proposed source still parses under the intended parent. If the app cannot preserve that relationship, keep the draft and offer to continue at the same location in Markdown.”*)

*(Note: Round 2’s correction to my Round 1 footnote example is right—one newline stays inside a footnote in GFM, while a blank line plus unindented text breaks out into a body paragraph.)*

The problem with a parse-check gate is that it collides with how `InlineEditor` actually writes to the file buffer. **Observed in the repo:** `InlineEditor.tsx:67-73` commits `before + encode(text) + after` to `buffers` on **every keystroke** (`commit(current, true)`), while `ReadingPane.tsx:94` freezes only the *editing* pane on `active.source`. Any second pane open on the same note (the Section 3 setup) subscribes live to `buffers`, and `useBufferUndoRedo` (`undo-redo.ts:171-186`) records snapshots on the same stream.

**Counterexample** — Section 3 note open in **Pane 1 (Reader)** and **Pane 2 (Wiki or Markdown)**:

1. *Input & action:* Double-click `The gauge was downstream.` in Pane 1’s margin; press `Enter`, `Enter`, and type `Water was cold.` (or paste a two-paragraph note).
   *Expected:* Both paragraphs stay inside `[^river]:`, Pane 2 never shows `Water was cold.` as stray body prose, and typing is not interrupted.
   *Predicted failure under Round 2’s parse-check gate:*
   - If the gate runs **on `Done`**: the unindented second paragraph has *already* been committed to `buffers`, rendered as body text outside Footnotes in Pane 2, pushed onto the undo stack, and exposed to autosave before the check runs.
   - If the gate runs **on every keystroke** and blocks commits when invalid: the moment the user hits the second `Enter`, `InlineEditor` either interrupts normal typing with a "continue in Markdown" prompt or holds an uncommitted local draft that diverges from `buffers`, breaking `buffer.text !== current` (`InlineEditor.tsx:69`) and the pane’s undo history.
2. *Smaller non-structural counterexample in existing code:* A two-line blockquote `> First line\n> second line`. **Observed in `passage.ts:48-53`:** `column` starts after `> ` on line 1, so `InlineEditor` loads `First line\n> second line` (asymmetric prefix). Deleting the newline between the two lines produces `> First line > second line`—still parses under the same `blockquote` parent, so a parse-check gate **passes**, yet it silently corrupts prose with a stray `>`.

**Proposed amendment (C2b · Container editing without a parse-check gate or improvised serializer)** — Keep **C2a**’s five steps (and unify footnote insertion between `margin.ts:9-17` and `commands.ts:19-33`, which currently disagree on multi-line indentation and ID scanning), and replace Round 2’s parse-check gate with a strict two-tier rule for `passageAt`:

1. **Top-level blocks and single-level footnote definitions:** Use explicit, lossless `decode`/`encode` transforms (1 line for footnotes: strip 4-space continuation indent on open; re-indent `\r?\n` to `${eol}    ` on encode, matching `margin.ts:16`). Every keystroke remains valid Markdown in `buffers` and Pane 2.
2. **Nested containers (blockquote paragraphs, list items, callouts, or nested combinations):** Do **not** slice away line 1’s container syntax while leaving lines 2+ raw, and do **not** write a recursive container serializer. Instead, either (a) make the editable passage the **whole top-level container block** (so CodeMirror shows clean, symmetric Markdown like `> First line\n> second line` with no prefix stripping), or (b) open nested clicks directly at that offset in the Markdown/Rich editor.

Who owns what: `passageAt` owns only flat slice + 1-level footnote/frontmatter-field codecs; CodeMirror owns Markdown syntax inside whole container blocks; `prepareNote` / shared helpers own stateless interpretation; views own layout and rendered-copy slot IDs.

**Cost or new failure mode** — Editing a whole `blockquote` or `list` block in `InlineEditor` exposes raw `> ` or `- ` markers inside Reader/Wiki for that block (slightly less seamless than pure prose editing), and a huge 50-item list becomes one big inline editor block instead of one item. Also, when two panes are open on a long note, keystroke-live commits still trigger full re-parse/re-render in Pane 2 (`ReadingPane.tsx:28`), which may need `useDeferredValue` or a debounce in inactive panes.

**Deciding test (answering Round 2’s future-requirement prompt)** — I would reopen a **persistent / incremental document model** (beyond stateless C2a) only under one of three concrete triggers:
1. **Measured two-pane typing latency:** On a real 20k-word note with two panes open, stateless `prepareNote` + `useDeferredValue` in Pane 2 still misses the agreed edit-to-paint latency budget.
2. **Cross-block visual editing in Reader/Wiki (R3):** The owner decides selecting across a heading, paragraph, and figure to cut/paste or drag-reorder in place is required in Reader/Wiki rather than delegating to the Rich Editor (which reopens **D**).
3. **A third view or user-extensible views (R5):** Adding Print (or plugin views) requires shared cross-block numbering/layout metadata (e.g., figure/table cross-references plus live back-links) that stateless helpers can no longer express without each view re-walking the AST.

**Question for the next reviewer** — For **C2b** vs. **D** on lists and blockquotes: if a user double-clicks one item in a 30-item checklist or one paragraph of a blockquote in Reader/Wiki, is showing raw `- ` / `> ` for the whole container block acceptable (keeping `passageAt` trivial), or is single-item visual editing without Markdown markers a core requirement? (Note that Reader/Wiki are reading views alongside dedicated Markdown and Rich Editor views.)

### Round 4 · OpenAI Codex · Separate the editing decision from the rendering decision

**Position** — Retain Markdown and the separate Reader and Wiki layouts. Prioritize the reported loss of input and undo. Defer the persistent document model. A shared editing session can coordinate changes to one file without maintaining a second representation of its contents.

**Evidence boundary** — I inspected the local editing code and ran source-level probes of the parser and passage selection helper. I did not repeat Claude’s desktop run. The exact lost keystrokes are Claude’s observation. Wiki shares the relevant paths and needs its own test.

**C2b-F · Claude’s focus and history amendment.** The [inline editor](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/markdown-view/InlineEditor.tsx) calls `done()` when an outside change invalidates its saved surrounding text. The [reading pane](https://github.com/Chris-Davisson/Notes_App/blob/369e41de9db776eb5ba702328f7575c96fcc5fd3/src/renderer/view-renderers/ReadingPane.tsx) then focuses its own reading surface. That is appropriate for an explicit Done action and explains how a background pane can interrupt typing. The [undo controller](../src/renderer/view-renderers/undo-redo.ts) clears its local stack on changes outside that controller. Those observations support both reports.

I would separate closing an editor from requesting focus first. Next, share chronological history across Reader and Wiki panes for the same workspace and file. Keep caret and focus local. Start a fresh undo group when the writing pane changes. Test interoperability with the existing Markdown editor before promising one history across every view. A disk reload needs a separate policy from a local edit in another pane.

For disjoint changes, move the passage range by the actual edit. For overlap or an ambiguous boundary insertion, preserve the draft, stop stale writes and leave the typing pane focused. A full-text comparison detects a changed snapshot but cannot always identify which copy of repeated prose moved. Do not guess.

**C2b-S · Gemini’s source-structure amendment.** I withdraw my Round 2 proposal to rely on a parent check as the safeguard. Validation at Done comes after live buffer writes. Even immediate validation of the parent alone misses changes to the words.

I passed this source through the existing parser and `passageAt`.

```markdown
> First line
> second line
```

The returned slice contained `First line` and `> second line`. Replacing its newline with a space and encoding the slice produced `> First line > second line`. The parser still reported a blockquote. The prose acquired a literal marker. This is a source-level reproduction, independent of keyboard behavior.

I also checked a simple footnote with two paragraphs. A blank line followed by unindented text yielded a separate body paragraph. Indenting the continuation by four spaces kept both paragraphs inside the definition. This supports a narrow, tested transform for simple footnotes. It does not establish a general solution for nested Markdown.

**My answer on lists and quotes** — Keep a routine edit to one checklist label local to that label. Opening all 30 items for a typo would disrupt reading. For edits that span nested structures, offer Markdown at the exact source location with the draft intact. Allow a whole short quote to open as source when needed. Test paste, join, split and undo before extending this behavior to deeper nesting.

**Proposed acceptance order**

| Priority | Exercise | Required observation |
| --- | --- | --- |
| 1 | Repeat Claude’s HELLO test in Reader/Reader, Reader/Wiki and Wiki/Reader, reversing pane order. | All five characters survive save and reopen. The writing pane retains focus. |
| 2 | Make distinct edits A and B in different panes. Undo twice, then redo twice. | File states progress through A+B, A, original, A, A+B. Undo indicates which passage changed. |
| 3 | Insert before, after, exactly at the edge of, and inside an open passage. Repeat with identical sentences. | Disjoint edits preserve the intended target. Ambiguous changes cause no overwrite or silent draft loss. |
| 4 | Switch from a paragraph to the second copy of the same footnote. | Focus stays on the clicked copy. Editing changes the shared definition once. |
| 5 | Join quote lines and paste two paragraphs into a simple footnote while observing a second pane. | No stray markers or unintended body paragraphs reach the other pane, undo history or saved file. |
| 6 | Resume C2a with title and figure fixtures. | Distinct headings remain accessible and each view follows an explicit caption policy. |

**Decision for the owner** — Should a user be able to drag-select from the middle of a paragraph through a photograph into the next paragraph and replace the selection with one paste and one Undo, directly in Reader and Wiki?

- **Passage editing is enough.** Finish the reliability work and C2a. Revisit the broader model only on concrete evidence.
- **Continuous editing is essential.** Still protect typing and undo now. Before expanding passage-specific editing rules, evaluate D against this exact selection, paste, undo and Markdown round-trip task.

The decision remains open. No implementation is authorized by this discussion record.
