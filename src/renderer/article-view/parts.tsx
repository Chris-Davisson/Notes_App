import { withMarkdownTree, type CardMarkdownContext } from '../whiteboard-view/markdown';
import { Fragment, type ReactNode } from 'react';
import { propertyLabel } from '../../shared/article';
import type { RichContext } from '../rich-editor/context';
import { noteImage } from './note-image';
import { Icon } from '../styles/Icon';
import type { BuiltArticle, Section } from './build';

/** Title, short description, aliases and tags. `onEdit` adds the Edit button. */
export function ArticleHeader({ article, onEdit }: { article: BuiltArticle; onEdit?(): void }) {
  const { head } = article;
  return (
    <header className="article__header">
      <div className="article__title-row">
        <h1 className="article__title" data-field="title" data-heading-line={article.titleLine}>{article.title}</h1>
        {onEdit && (
          <button type="button" className="article__edit" onClick={onEdit} title="Edit this article">
            Edit
          </button>
        )}
      </div>
      {head.summary && <p className="article__summary" data-field="summary">{head.summary}</p>}
      {(head.aliases.length > 0 || head.tags.length > 0) && (
        <div className="article__meta">
          {head.aliases.length > 0 && <span className="article__aliases">Also known as {head.aliases.join(', ')}</span>}
          {head.tags.map((t) => (
            <span key={t} className="article__tag">{t}</span>
          ))}
        </div>
      )}
    </header>
  );
}

/** The info box: the picture and the note's other properties. Nothing when there are neither. */
export function Infobox({ article, ctx, md, animate = false }: { article: BuiltArticle; ctx: RichContext; md(source: string): ReactNode; animate?: boolean }) {
  const { head } = article;
  const image = head.image ? noteImage(ctx, head.image, animate)?.content : null;
  if (head.facts.length === 0 && !image) return null;
  return (
    <table className="article__infobox" data-testid="article-infobox">
      <thead>
        <tr>
          <th colSpan={2} className="article__infobox-title">{article.title}</th>
        </tr>
      </thead>
      <tbody>
        {image && (
          <tr>
            <td colSpan={2} className="article__infobox-image">{image}</td>
          </tr>
        )}
        {head.facts.map((f) => (
          <tr key={f.key}>
            <th scope="row">{propertyLabel(f.key)}</th>
            <td data-field={Array.isArray(f.value) ? undefined : f.key}>{Array.isArray(f.value) ? f.value.map((v, i) => <div key={i}>{md(v)}</div>) : md(f.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The Contents list. Without `onJump` the entries are plain text (a board card, where a click selects the card). */
export function Contents({ sections, current, onJump }: { sections: readonly Section[]; current?: number; onJump?(index: number): void }) {
  const top = Math.min(...sections.map((s) => s.depth));
  return (
    <nav className="article__contents" aria-label="Contents">
      <p className="article__contents-title"><Icon name="bullet" />Contents</p>
      <ol>
        {sections.map((s, i) => (
          <li key={i} className={i === current ? 'is-current' : undefined} style={{ ['--level' as string]: s.depth - top }}>
            {onJump ? <button type="button" onClick={() => onJump(i)}>{s.text}</button> : <span>{s.text}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Render both sides of Contents from a single parse, so a footnote in the lead
 * can use a definition after the last section and both keep their source lines. */
export function articleBody(article: BuiltArticle, context: CardMarkdownContext) {
  const ids = new Map<string, number>();
  const footnote = (id: string) => {
    if (!ids.has(id)) ids.set(id, ids.size + 1);
    return <sup><button className="article__ref" type="button" data-footnote={ids.get(id)}>[{ids.get(id)}]</button></sup>;
  };
  return withMarkdownTree(article.root, { ...context, links: true, sourceLine: article.bodyLine, footnote }, draw => {
    const lead: ReactNode[] = [];
    const rest: ReactNode[] = [];
    const notes = new Map<string, ReactNode>();
    for (const [i, node] of article.root.children.entries()) {
      if (node.type === 'footnoteDefinition' || node.type === 'definition') continue;
      const group = (node.position?.start.offset ?? 0) < article.split ? lead : rest;
      group.push(<Fragment key={i}>{draw(node)}</Fragment>);
    }
    for (const node of article.root.children) {
      if (node.type !== 'footnoteDefinition') continue;
      notes.set(node.identifier, node.children.map((child, i) => <Fragment key={i}>{draw(child)}</Fragment>));
    }
    const references = [...ids].map(([id, number]) => (
      <li key={id} tabIndex={-1} data-note={number}>{notes.get(id)}</li>
    ));
    return { lead, rest, references };
  });
}
