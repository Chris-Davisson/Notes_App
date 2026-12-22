import type { Nodes, Paragraph, Root, RootContent } from 'mdast';
import { Fragment, type ReactNode } from 'react';
import { articleHead, readFrontmatter } from '../../shared/article';
import { parseMarkdown } from '../../shared/md-bridge';
import { wsBasename } from '../../shared/workspace-path';
import { plain } from '../article-view/build';
import { noteImage } from '../article-view/note-image';
import { type CardMarkdownContext, withMarkdownTree } from '../whiteboard-view/markdown';

function ReaderFigure({ line, caption, children }: { line?: number; caption: string; children: ReactNode }) {
  return (
    <figure data-source-line={line}>
      <div className="reader-print">
        {children}
        <button type="button" className="reader-enlarge" aria-label={caption ? `Enlarge image, ${caption}` : 'Enlarge image'} />
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

const isImage = (c: Nodes) => c.type === 'image' || c.type === 'imageReference' ||
  (c.type === 'wikiLink' && c.embed && /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)([?#|]|$)/i.test(c.value));
const space = (c: Nodes) => c.type === 'break' || (c.type === 'text' && !c.value.trim());

/** Markdown joins adjacent lines into a single paragraph. Preserve images placed
 * on their own lines as separate figures, keeping in-sentence images inline. */
function separateFigures(node: RootContent, source: string): RootContent[] {
  if (node.type !== 'paragraph' || !node.children.some(isImage) || node.children.every(c => isImage(c) || space(c))) return [node];
  const parts: Paragraph[] = [];
  let group: Paragraph['children'] = [];
  const flush = () => {
    const first = group.find(c => !space(c));
    if (first?.position) {
      const start = { ...first.position.start };
      if (first.type === 'text' && /^\r?\n/.test(first.value)) {
        start.line++;
        start.column = 1;
      }
      parts.push({ type: 'paragraph', children: group, position: { start, end: group.at(-1)!.position!.end } });
    }
    group = [];
  };
  for (const c of node.children) {
    const from = c.position?.start.offset;
    const to = c.position?.end.offset;
    if (isImage(c) && from !== undefined && to !== undefined &&
      !source.slice(source.lastIndexOf('\n', from) + 1, from).trim() && /^[ \t]*(?:\r?\n|$)/.test(source.slice(to))) {
      flush();
      group.push(c);
      flush();
    } else group.push(c);
  }
  flush();
  return parts;
}

function figures(node: Nodes, draw: (node: Nodes) => ReactNode, titles: Map<string, string>) {
  if (node.type !== 'paragraph') return null;
  const items = node.children.filter(c => !space(c));
  if (!items.length || !items.every(isImage)) return null;

  return (
    <div className="reader-figures">
      {items.map((item, i) => {
        const title = item.type === 'image' ? item.title : item.type === 'imageReference' ? titles.get(item.identifier) : undefined;
        const alt = item.type === 'wikiLink' ? item.value.split('|')[1] : 'alt' in item ? item.alt : '';
        const label = alt?.trim() ?? '';
        const caption = title?.trim() || (/^(?:image|photo|\d+(?:x\d+)?)$|\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(label) ? '' : label);
        return (
          <ReaderFigure key={i} line={item.position?.start.line} caption={caption}>{draw(item)}</ReaderFigure>
        );
      })}
    </div>
  );
}

export function buildBook(source: string, context: CardMarkdownContext) {
  const head = articleHead(readFrontmatter(source));
  const image = head.image && noteImage({ basePath: context.boardPath, files: context.files, workspaceId: context.workspaceId }, head.image, true);
  const cover = image ? (
    <div className="reader-cover reader-figures">
      <ReaderFigure caption={image.caption}><span className="rich-image">{image.content}</span></ReaderFigure>
    </div>
  ) : null;
  let root: Root;
  try {
    root = parseMarkdown(source);
  } catch {
    root = { type: 'root', children: [{ type: 'code', value: source }] };
  }
  const titles = new Map<string, string>();
  for (const n of root.children) if (n.type === 'definition' && n.title) titles.set(n.identifier, n.title);
  const body = root.children.filter(n => !['yaml', 'toml', 'definition', 'footnoteDefinition'].includes(n.type))
    .flatMap(node => separateFigures(node, source));
  const first = body[0];
  const heading = first?.type === 'heading' && first.depth === 1 ? body.shift() : undefined;
  const title = head.title || (heading && plain(heading)) || wsBasename(context.boardPath).replace(/\.[^.]+$/, '');
  const sections = [{ title, depth: 1, block: -1 }];
  const ids = new Map<string, number>();
  let refs = new Set<string>();
  const footnote = (id: string) => {
    if (!ids.has(id)) ids.set(id, ids.size + 1);
    refs.add(id);
    return <sup><button type="button" data-ref={id} aria-label={`Footnote ${ids.get(id)}`}>{ids.get(id)}</button></sup>;
  };
  return withMarkdownTree(root, { ...context, links: true, footnote }, draw => {
    const blocks = body.map((node, block) => {
      if (node.type === 'heading' && node.depth <= 3) sections.push({ title: plain(node), depth: node.depth, block });
      refs = new Set();
      const gallery = figures(node, draw, titles);
      const content = gallery ?? draw(node);
      const wide = node.type === 'table' || node.type === 'code' || Boolean(gallery);
      return { content, wide, illustrated: Boolean(gallery), line: node.position?.start.line ?? 1, refs: [...refs] };
    });
    const notes = new Map<string, ReactNode>();
    for (const n of root.children) {
      if (n.type !== 'footnoteDefinition') continue;
      notes.set(n.identifier, n.children.map((c, i) => <Fragment key={i}>{draw(c)}</Fragment>));
    }
    const words = body.reduce((sum, node) => sum + (plain(node).match(/\S+/g)?.length ?? 0), 0);
    return { title, cover, line: heading?.position?.start.line ?? 1, summary: head.summary, sections, blocks, ids, notes, words };
  });
}

export function excerpt(text: string) {
  const summary = articleHead(readFrontmatter(text)).summary;
  if (summary) return summary.slice(0, 300);
  try {
    const para = parseMarkdown(text).children.find((n: Nodes) => n.type === 'paragraph');
    if (para) return plain(para).slice(0, 300);
  } catch { /* An incomplete preview can end mid-block. */ }
  return text.slice(0, 200);
}
