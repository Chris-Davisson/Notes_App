# article-view

> **Process:** renderer.

## Purpose

Displays a Markdown note as an article with properties, contents and backlinks. The Article view is available for non-Kanban notes. The `layout: article` property selects it under Automatic opening preferences.

## Contract

The view takes `ViewRendererProps` ([`src/contracts/view-renderers.ts`](../../contracts/view-renderers.ts), `view: 'article'`). The Properties form and Article view share [scalar and list parsing](../../shared/frontmatter.ts). Article metadata lives in [`src/shared/article/index.ts`](../../shared/article/index.ts).

## Behavior

The right-click menu filters `tasksWithModel` for the current selection. Without an applicable task, the native menu handles the click. A task can target the lead, a section, a paragraph or the info box. **Edit** or a double-click opens the Markdown editor below the formatted article.

- `prepare.ts` reads YAML or simple TOML properties, promotes a leading H1 unless it differs from a title property, and falls back to the filename. Only top-level H1–H3 headings enter Contents. Reader shares the resulting blocks, figure captions, full-file positions and footnote numbers.
- `build.ts` preserves Markdown excerpts with reference definitions for article tasks. The live page and card render the original tree through `parts.tsx`. Cards keep links and footnote markers inert.
- `ArticleView.tsx` shows the header (title, `summary`, `aliases`, `tags` and an Edit button), an info box of the remaining properties with an optional `image` or `cover`, the lead, Contents, the body, numbered footnotes and *Linked from* (`refs:incoming`, re-queried on `refs:changed`). Text renders through the board cards' safe React renderer (`whiteboard-view/markdown.tsx`, `links: true`), so links and wikilinks open on a plain click.
- Contents sits in a sticky side rail when the pane is wide enough, and as a box after the lead otherwise; the rail marks the section in view. Each tab keeps its scroll position.
- `app-shell` opens `layout: article` notes in this view once per tab (like Kanban `.md` files). New Article (New menu, *New Wiki Article* in the palette) writes `articleTemplate` and opens it in Markdown for writing. Agents write articles with `articleMarkdown` (`src/shared/article`) through the MCP actions `preview_article` and `create_article` ([agent-support](../../main/agent-support/BLOCK.md)); the result reads back through `articleHead` unchanged.
- **On boards** (`ArticleCard.tsx`): a note card on a Page or Canvas can show the note as an article from its saved text (`renderArticle`, supplied by view-renderers). It shares the header, info box and Contents with the view (`parts.tsx`), without the Edit button, rail, backlinks or clickable Contents.
- **Styles** (`article-view.css`): the writing width of the Markdown view, serif title and section headings (`--font-serif`), `--size-article-rail` and `--size-infobox-width`.

`navigate.ts` is shared with Reader. Contents moves the focus with the page, and Escape in a note returns to the citation that opened it.

## Dependencies

buffer-store, reference-index (through IPC), rich-editor (`context.ts` link and image resolution, `rich-doc.css`), whiteboard-view (`markdown.tsx`), md-bridge (`parseMarkdown`)

## Budget rows owned

none

## Tests

`src/shared/article/article.test.ts` covers frontmatter shapes, opting in, the template, and that `articleMarkdown` output reads back as the same article. `ArticleCard.test.tsx` covers the card article's parts. `article-view.test.ts` covers the title, lead and section split and reference definitions. `cross-view.test.tsx` compares Reader and Wiki from the same files.
