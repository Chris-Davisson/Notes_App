import type { Nodes } from 'mdast';
import { Fragment, type ReactNode } from 'react';
import { articleHead, readNoteProperties } from '../../shared/article';
import { parseMarkdown } from '../../shared/md-bridge';
import { figureItems, plain, prepareNote } from '../article-view/prepare';
import { noteImage } from '../article-view/note-image';
import { type CardMarkdownContext, withMarkdownTree } from '../whiteboard-view/markdown';

function ReaderFigure({ line, cover, caption, children, position }: { position?: Nodes['position']; line?: number; cover?: boolean; caption: string; children: ReactNode }) {
  return (
    <figure {...(cover ? { 'data-field': 'image', 'data-field-line': line } : { 'data-source-line': line })}>
      <div className="reader-print">
        {children}
        <button type="button" className="reader-enlarge" aria-label={caption ? `Enlarge image, ${caption}` : 'Enlarge image'} />
      </div>
      <button type="button" className="reader-remove" data-start={position?.start.offset} data-end={position?.end.offset}
        aria-label={position ? 'Remove image' : 'Remove cover'} title="Remove image from note">×</button>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

function figures(node: Nodes, draw: (node: Nodes) => ReactNode, titles: Map<string, string>) {
  const items = figureItems(node, titles);
  if (!items) return null;
  return (
    <div className="reader-figures">
      {items.map(({ item, caption }, i) => {
        return (
          <ReaderFigure key={i} position={item.position} line={item.position?.start.line} caption={caption}>{draw(item)}</ReaderFigure>
        );
      })}
    </div>
  );
}

export function buildBook(source: string, context: CardMarkdownContext) {
  const { head, root, body, title, titleLine, titles, sections: outline, ids, footnotes } = prepareNote(source, context.boardPath);
  const image = head.image && noteImage({ basePath: context.boardPath, files: context.files, workspaceId: context.workspaceId }, head.image, true);
  const cover = image ? (
    <div className="reader-cover reader-figures">
      <ReaderFigure cover line={head.lines.image} caption={image.caption}><span className="rich-image">{image.content}</span></ReaderFigure>
    </div>
  ) : null;
  const sections = [{ title, depth: 1, block: -1 }, ...outline.map(({ text, depth, block }) => ({ title: text, depth, block }))];
  const footnote = (id: string) => <sup><button type="button" data-ref={id} aria-label={`Footnote ${ids.get(id)}`}>{ids.get(id)}</button></sup>;
  return withMarkdownTree(root, { ...context, links: true, footnote }, draw => {
    const blocks = body.map(({ node, refs, counts }) => {
      const gallery = figures(node, draw, titles);
      const content = gallery ?? draw(node);
      const wide = node.type === 'table' || node.type === 'code' || Boolean(gallery);
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      const anchor = node.type === 'paragraph' && !gallery && start !== undefined && end !== undefined
        ? { start, end: start + source.slice(start, end).trimEnd().length } : undefined;
      return { content, wide, anchor, start, end, illustrated: Boolean(gallery), line: node.position?.start.line ?? 1, refs, counts };
    });
    const notes = new Map<string, ReactNode>();
    for (const n of footnotes.values()) {
      notes.set(n.identifier, n.children.map((c, i) => <Fragment key={i}>{draw(c)}</Fragment>));
    }
    const words = body.reduce((sum, { node }) => sum + (plain(node).match(/\S+/g)?.length ?? 0), 0);
    return { title, cover, line: titleLine, summary: head.summary, summaryLine: head.lines.summary, sections, blocks, ids, notes, words };
  });
}

export function excerpt(text: string) {
  const summary = articleHead(readNoteProperties(text)).summary;
  if (summary) return summary.slice(0, 300);
  try {
    const para = parseMarkdown(text).children.find((n: Nodes) => n.type === 'paragraph');
    if (para) return plain(para).slice(0, 300);
  } catch { /* An incomplete preview can end mid-block. */ }
  return text.slice(0, 200);
}
