import { withMarkdownTree, type CardMarkdownContext } from '../whiteboard-view/markdown';
import { Fragment, type ReactNode } from 'react';
import { propertyLabel } from '../../shared/article';
import type { RichContext } from '../rich-editor/context';
import { figureItems } from './prepare';
import { noteImage } from './note-image';
import { Icon } from '../styles/Icon';
import type { BuiltArticle, Section } from './build';

/** Title, short description, aliases and tags. `onEdit` adds the Edit button. */
export function ArticleHeader({ article, onEdit, editable }: { article: BuiltArticle; editable?: boolean; onEdit?(): void }) {
  const { head } = article;
  return (
    <header className="article__header">
      <div className="article__title-row">
        <h1 className="article__title" data-field={editable ? 'title' : undefined} data-field-line={editable ? article.titleLine : undefined}>{article.title}</h1>
        {onEdit && (
          <button type="button" className="article__edit" onClick={onEdit} title="Edit this article">
            Edit
          </button>
        )}
      </div>
      {head.summary && <p className="article__summary" data-field={editable ? 'summary' : undefined} data-field-line={editable ? head.lines.summary : undefined}>{head.summary}</p>}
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
export function Infobox({ article, ctx, md, animate = false, editable }: { article: BuiltArticle; editable?: boolean; ctx: RichContext; md(source: string): ReactNode; animate?: boolean }) {
  const { head } = article;
  const image = head.image ? noteImage(ctx, head.image, animate) : null;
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
            <td colSpan={2} className="article__infobox-image" data-field={editable ? 'image' : undefined} data-field-line={editable ? head.lines.image : undefined}>
              <figure>{image.content}{image.caption && <figcaption className="article__caption">{image.caption}</figcaption>}</figure>
            </td>
          </tr>
        )}
        {head.facts.map((f) => (
          <tr key={f.key}>
            <th scope="row">{propertyLabel(f.key)}</th>
            <td data-field={editable ? f.key : undefined} data-field-line={editable ? f.line : undefined}>{Array.isArray(f.value) ? f.value.map((v, i) => <div key={i}>{md(v)}</div>) : md(f.value)}</td>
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
            {onJump ? <button type="button" aria-current={i === current ? 'location' : undefined} onClick={() => onJump(i)}>{s.text}</button> : <span>{s.text}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Render both sides of Contents from a single parse, so a footnote in the lead
 * can use a definition after the last section and both keep their source lines. */
export function articleBody(article: BuiltArticle, context: CardMarkdownContext, card = false) {
  const { ids } = article;
  const footnote = (id: string) => card ? <sup>[{ids.get(id)}]</sup> : (
    <sup><button className="article__ref" type="button" aria-label={`Footnote ${ids.get(id)}`} data-footnote={ids.get(id)}>[{ids.get(id)}]</button></sup>
  );
  return withMarkdownTree(article.root, { ...context, links: !card, footnote }, draw => {
    const lead: ReactNode[] = [];
    const rest: ReactNode[] = [];
    for (const [i, { node }] of article.body.entries()) {
      const group = (node.position?.start.offset ?? 0) < article.split ? lead : rest;
      const items = figureItems(node, article.titles);
      group.push(items ? (
        <div key={i} className="article__figures" data-source-line={card ? undefined : node.position?.start.line}>
          {items.map(({ item, caption }, index) => (
            <figure key={index} data-source-line={card ? undefined : item.position?.start.line}>
              {draw(item)}
              {caption && <figcaption className="article__caption">{caption}</figcaption>}
            </figure>
          ))}
        </div>
      ) : node.type === 'table' ? <div key={i} className="article__wide">{draw(node)}</div>
        : <Fragment key={i}>{draw(node)}</Fragment>);
    }
    const references = [...ids].map(([id, number]) => (
      <li key={id} tabIndex={card ? undefined : -1} data-note={number}>
        {article.footnotes.get(id)?.children.map((child, i) => <Fragment key={i}>{draw(child)}</Fragment>)}
        {!card && <button className="article__return" type="button" title="Back to the text" aria-label={`Back from footnote ${number}`}>↩</button>}
      </li>
    ));
    return { lead, rest, references };
  });
}
