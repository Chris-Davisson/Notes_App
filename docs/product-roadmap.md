# Product roadmap

**Draft for discussion · December 2026.** No dates and no engineering plan yet. Each step gets its own plan when its turn comes. Speed and memory work is tracked in the [performance roadmap](../FUTURE_FEATURES.md).

## The goal

Write something once, use it wherever it helps, and always be able to get back to where it came from.

The test is a real project. Read some sources, pull out what matters, arrange it, and finish a document. Come back a month later, see what changed, and update it without piecing the project together again.

## The direction

Three ideas cover almost everything on the wish list.

| Idea | What it means | What it replaces |
| --- | --- | --- |
| **Quotes that know their source** | Any passage can be placed in another note, Page or Canvas, with a link back to the exact spot | Copying text and losing where it came from |
| **Drafts built from other notes** | A Markdown note can show live sections of other notes in the order you choose | Asking Page or Canvas to be a manuscript |
| **Views** | Search can show tasks, pictures or notes as what they are, and any result can be saved | A separate feature each for tasks, collections, galleries and dashboards |

Quick capture feeds these, and HTML pages can draw them in new ways.

### Rules

These come from what has already gone wrong, including the home page that never stayed accurate.

1. **Each fact has one home.** Everywhere else quotes it or shows it live. Nobody maintains a second copy.
2. **Records are never rewritten.** Captures and meeting notes stay as they were written, and conclusions go in a new place. The home page drifted because it was both the record and the summary, so every update erased some context.
3. **AI does no filing.** It can help write a draft from sources you picked. It does not decide where things belong.
4. **Everything stays an ordinary file** that is readable without the app.
5. **Build into the screens that exist.** No new home screen and no new editor. Anything optional gets a switch in Settings.

## The steps

| Step | What you can do afterwards | Size | Needs |
| --- | --- | --- | --- |
| **1. Links that land** | Click a link to a heading or passage and arrive there | Small | |
| **2. Quotes** | Reuse a passage anywhere and get back to its source | Medium | 1 |
| **3. Drafts** | Build a document from live sections, quotes and your own writing | Large | 1, 2 |
| **4. Task view** | See and tick off every open task without choosing a board | Medium | |
| **5. Views for everything else** | Browse pictures, files and notes visually and save the result | Large | 4 |
| **6. Inbox** | Save a thought from any app without choosing a place for it | Medium | |
| **7. PDFs and screenshots** | Search inside them and quote from them | Large | 2, 5 |
| **8. HTML templates** | Design your own look for a saved view | Medium | 5 |

Steps 1 to 3 are the main path. Steps 4 and 6 stand alone, so either can move up whenever it would help more. Sizes are relative guesses.

### 1. Links that land

A link such as `[[Setup#Installation]]` opens the Setup note today but ignores the heading. Every later step depends on arriving at the exact place, and fixing it improves the app by itself.

- Links to headings open at that heading in Markdown, Reader, Wiki and Docs.
- A Canvas card can show one section of a note. The file format has a field for this, and the app keeps the field but still shows the whole note.

**Done when** a heading link works from a note, a Page and a Canvas card, and a missing heading opens the note and says so.

### 2. Quotes

Select a passage in Reader or Markdown and choose **Quote in…**. Pick an open Page, Canvas or note, or copy it to paste yourself. Add a line about why it matters if you like.

A quote is ordinary Markdown. It looks the same in a note, on a Page and on a Canvas card.

```markdown
> The trial used a five-minute sampling interval.
>
> [[Bench note]]

Explains the battery estimate.
```

The link also needs to carry enough to find the passage again. The leading candidate is the text fragment form browsers use (`#:~:text=`), which can hold a few words from either side for sentences that appear twice.

- **Drift check.** The quote holds the original words, so the app can look for them in the source. If they are gone, the quote says **Source changed** and offers a comparison. The quoted words never change by themselves.
- **Used in.** The source note lists where it has been quoted, in the Links panel.
- **Personal highlights** stay private to this computer until you quote them. They currently work in Reader only and do not travel with sync.

**What is missing.** Reader highlights are found by their position in the formatted page, so matching them to the Markdown underneath needs care. Links written inside Page and Canvas text cards are not indexed, so quotes there would be missing from **Used in** and would break when a source is renamed. That has to be fixed in this step.

**Done when** one passage is quoted in a note and on a Canvas, its source is edited, renamed and synced to another computer, and both quotes still explain themselves.

**Should `.canvas` go?** No. The trouble is that a passage has no address, and a new format would have the same trouble. Canvas stays the place for arranging ideas.

### 3. Drafts

Markdown is poor at larger works because it cannot show one note inside another. The syntax already exists: `![[Setup#Installation]]` on its own line. Obsidian displays it as the section itself. This app displays it as a link.

A draft is therefore a normal note that mixes three things.

| In the draft | Behavior | Use it for |
| --- | --- | --- |
| Your own writing | Edited in place | Introductions, conclusions |
| A quote | Stays as captured, flags a changed source | Evidence, what was said or decided |
| A live section | Always shows the current text, edited in its own note | Setup steps, shared procedures |

- Reader, Wiki, Docs and Print show live sections as part of the page.
- An outline beside the editor lets you drag sections into order and drop notes in.
- **Make draft** on a Canvas selection starts a draft from those cards. Moving cards later does not disturb it.
- **Export** writes a complete copy with every section filled in, as Markdown and PDF. The app has a Print look but cannot create a PDF yet.
- **What changed** compares the draft with its last export, so you can see which sections moved underneath your conclusions.

**When the goal changes but the files do not.** A report can be accurate and still answer the wrong question. A draft can name its question and current decision as two properties, using the existing properties form. They appear at the top whenever you return. The decision links to the note where it was made, so an older decision remains in its own dated note. The app cannot detect that a goal changed. It can put the old goal in front of you.

**Done when** a real document is finished this way, a source changes, and an updated export takes minutes while the old export stays the same.

### 4. Task view

Type `- [ ]` anywhere and carry on. The task stays in the meeting note where you wrote it. The task view collects them and links back, and ticking one there ticks the original.

- It opens from Search and works on the current folder or everything.
- Tasks are grouped by the note they came from, with due dates and progress, so a task keeps its context.
- Kanban stays for work that needs stages. A card counts as one task.

**Head start.** The code that finds, completes and reschedules tasks was written and tested for the Today page, and is still in the git stash. This step would reuse that part and leave the page itself out.

**Done when** a week of real meeting notes produces a list you trust, with nothing missing or listed twice.

### 5. Views for everything else

Search is text heavy because it only returns lines of text. A view starts from the kind of thing you are after. No typing is required.

| Kind | Looks like |
| --- | --- |
| Pictures and PDFs | Thumbnails, by date |
| Notes with properties | Cards with a cover and a few facts, or a table when comparing |
| Quotes | The passage and its source, with unused ones easy to find |
| Dated notes | A timeline |

**How it should feel better than Obsidian Bases.**

- Start from a folder and see results at once. There is nothing to set up first.
- Narrow down by clicking what you see, such as a tag, a date or a status. There are no formulas and no query language.
- Change things where they are. Dragging a card from Planned to Active changes the property in that note.
- The filters are always visible, and saving the view puts it in the sidebar with your files.

Build it in two parts. Pictures and files come first, because the app already knows their type, date and folder. Property cards come second, because nothing collects properties across notes yet. Decide that alongside the search database proposed in the [performance roadmap](../FUTURE_FEATURES.md), so the same files are not indexed twice.

**Done when** you can find a screenshot remembered only as "last month, infrastructure, had a chart", and a reading list with covers takes under a minute to make.

### 6. Inbox

A keyboard shortcut opens a small window over whatever you are doing. Type or paste, press Enter, and it is gone. There is no title and no folder to pick.

- Each capture is its own small file in an `Inbox` folder. Two computers can then add to it without the conflicts a single shared file would cause.
- The Inbox reads as a timeline. It never has to be emptied.
- To use a capture, quote it or move it. Leaving it there is fine.

**Apple Notes.** Overlap with it in one direction. Keep using it on the phone and send things over from the share sheet through a Shortcut that saves into the Inbox. Matching edits in both directions would be fragile, and would bring drift back. This path needs a trial on a real phone. It relies on a cloud copy of the workspace, and items would arrive at the next manual sync.

**Limit.** The shortcut works only while Notes App is running.

**Done when** five thoughts captured during other work are still easy to find and use a week later, without sorting them.

### 7. PDFs and screenshots

The built-in PDF viewer lets the app read and set the page number, but not the text or the selection. So this goes in stages.

1. **Quote with page number.** Copy a passage in the PDF, choose **Quote in…**, and the app adds the page. This is small and could arrive with step 2.
2. **Search PDF text,** with results that open the right page. This needs a PDF text library.
3. **Read text in screenshots and scans** on this computer, always labelled as recognized text.
4. **Highlight directly in a PDF.** This means replacing the viewer, so only do it if the first stage proves too clumsy.

**Done when** a phrase from page 37 of a PDF can be found, quoted and reopened at that page.

### 8. HTML templates

Running code like a web page is a good idea applied one layer too low. Today an HTML page has to list files, open each one, make sense of it and then draw the result. Most of that is hidden, which is why it feels like too much happens behind the scenes.

Let the app do the finding and the page do the drawing.

- A saved view supplies the results. The page asks for "Reading list" and gets the same items you can see in the view.
- The view and its filters stay one click away, so you can always check what the page was given.
- Turn the template off and the view is still there. No information lives in the template.
- Standalone HTML tools keep working as they do now.

**Done when** one reading list appears as cards, a table and a custom bookshelf, and deleting the bookshelf loses nothing.

## What is already there

| Useful today | Still missing |
| --- | --- |
| [Highlight matching](../src/renderer/note-view/annotations.ts) that survives edits | Highlights outside Reader, and a link from a highlight to its source text |
| [Canvas files](../src/contracts/canvas.ts) that keep a section field and extra data | Showing just that section |
| [Task links](../src/shared/kanban-format/tasks.ts) back to a line or Page card | The same for quoted passages |
| [File moves](../src/main/reference-index/BLOCK.md) that repair links in notes | Links inside Page and Canvas text cards |
| [Search](../src/main/text-index/BLOCK.md) across notes, Pages, boards and HTML | PDFs, pictures, properties, and filters beyond folder |
| Append to Markdown Note, inside the app | Capture from other apps |
| [HTML pages](../src/main/web-sandbox/BLOCK.md) with per-page permission to read files | Results from a view |

## Not planned

- Finding related notes automatically, unlinked mentions and knowledge graphs
- Showing old notes at random. The app should bring something back only when it can say why, such as a quote whose source changed.
- AI that files or reorganizes notes
- A home page or daily journal that needs upkeep
- A replacement for `.canvas`, or a new file type for drafts
- Two-way sync with Apple Notes
- More file formats, more reading layouts and a plugin marketplace

## Open questions

1. **Which real project tests steps 1 to 3?** It should have several sources and need a finished document. Without one, it is hard to tell whether this works.
2. **Is a Markdown draft enough?** This roadmap assumes so. If dragging sections or reading the source feels bad in practice, a dedicated file type is the fallback.
3. **Should personal highlights travel with the workspace?** Keeping them private leaves notes untouched. The cost is that they stay on one computer until quoted.
4. **How much does phone capture matter?** If it matters a lot, step 6 moves up and the phone trial comes first.
