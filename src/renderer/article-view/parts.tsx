import type { ReactNode } from 'react';
import { propertyLabel } from '../../shared/article';
import { imageUrl, resolveWiki, type RichContext } from '../rich-editor/context';
import { Icon } from '../styles/Icon';
import type { BuiltArticle, Section } from './build';

/** Title, short description, aliases and tags. `onEdit` adds the Edit button. */
export function ArticleHeader({ article, onEdit }: { article: BuiltArticle; onEdit?(): void }) {
  const { head } = article;
  return (
    <header className="article__header">
      <div className="article__title-row">
        <h1 className="article__title">{article.title}</h1>
        {onEdit && (
          <button type="button" className="article__edit" onClick={onEdit} title="Edit in Markdown">
            Edit
          </button>
        )}
      </div>
      {head.summary && <p className="article__summary">{head.summary}</p>}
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
export function Infobox({ article, ctx, md }: { article: BuiltArticle; ctx: RichContext; md(source: string): ReactNode }) {
  const { head } = article;
  const image = head.image ? infoboxImage(ctx, head.image) : null;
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
            <td>{Array.isArray(f.value) ? f.value.map((v, i) => <div key={i}>{md(v)}</div>) : md(f.value)}</td>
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

/** The info box picture: a path, a relative link or a `[[wikilink]]` to a workspace image. */
function infoboxImage(ctx: RichContext, value: string): ReactNode {
  const wiki = /^!?\[\[([^\]]+)\]\]$/.exec(value.trim());
  const hit = wiki ? resolveWiki(ctx.files, wiki[1]!.split('|')[0]!) : null;
  const src = !hit ? imageUrl(ctx, value.trim()) : hit.status === 'resolved' ? imageUrl(ctx, `/${hit.path}`) : null;
  return src ? <img src={src} alt="" draggable={false} /> : null;
}
