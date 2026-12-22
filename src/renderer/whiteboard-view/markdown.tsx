import { Fragment, type ReactNode } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { parseMarkdown } from '../../shared/md-bridge';
import { markdownParts } from '../../shared/note-html/from-markdown';
import { draw, type DrawContext } from '../note-view/draw';

/**
 * Markdown as formatted text for a card (VISION §1 goal 2: no raw `#` or `**`
 * on screen), in the rich editor's markup, so an inert card looks like the
 * entered one (Phase 4 decision 12). The same HTML and drawing as every
 * formatted view of a note (`note-view`).
 */
export interface CardMarkdownContext {
  /** The file relative paths resolve from: the note, or a text card's board. */
  boardPath: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  /** Preserve single Enter line breaks and extra blank lines between blocks, and open links with Ctrl/Cmd+Click (Notebook Page cells). */
  preserveLineBreaks?: boolean;
}

const rendered = new Map<string, ReactNode>();
/** Rendered texts kept for reuse; the oldest is dropped past this. A card re-mounted by culling hits it. */
const CACHE_ENTRIES = 2000;

export function renderMarkdown(source: string, context?: CardMarkdownContext): ReactNode {
  const key = context ? `${context.workspaceId}\u0000${context.boardPath}\u0000${context.preserveLineBreaks ? '1' : '0'}\u0000${source}` : source;
  const hit = rendered.get(key);
  if (hit !== undefined) {
    // Refresh its place, so the cache drops the least recently used text.
    rendered.delete(key);
    rendered.set(key, hit);
    return hit;
  }
  let out: ReactNode;
  try {
    const parts = markdownParts(parseMarkdown(source));
    const ctx: DrawContext | undefined = context && {
      basePath: context.boardPath, workspaceId: context.workspaceId, files: context.files,
      ...(context.preserveLineBreaks ? { editable: true, links: 'modifier' } : {}),
    };
    out = context?.preserveLineBreaks ? withBlankLines(parts, ctx) : draw(parts.flatMap(part => part.html), ctx);
  } catch {
    out = <p>{source}</p>;
  }
  rendered.set(key, out);
  if (rendered.size > CACHE_ENTRIES) rendered.delete(rendered.keys().next().value!);
  return out;
}

/** Blocks with the leading and extra blank lines between them. */
function withBlankLines(parts: ReturnType<typeof markdownParts>, ctx: DrawContext | undefined): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  parts.forEach(({ at, html }, i) => {
    const blanks = !at ? 0 : last === 0 ? at.line - 1 : Math.max(0, at.line - last - 2);
    for (let b = 0; b < blanks; b++) out.push(<div key={`blank-${i}-${b}`} className="nb-blank-line" aria-hidden="true" />);
    out.push(<Fragment key={i}>{draw(html, ctx)}</Fragment>);
    if (at) last = at.endLine;
  });
  return out;
}
