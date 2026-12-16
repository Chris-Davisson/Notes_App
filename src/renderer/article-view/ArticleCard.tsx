import { useMemo } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import type { RichContext } from '../rich-editor/context';
import { renderMarkdown } from '../whiteboard-view/markdown';
import { buildArticle } from './build';
import { ArticleHeader, Contents, Infobox } from './parts';
import '../rich-editor/rich-doc.css';
import './article-view.css';

export interface ArticleCardProps {
  path: WsPath;
  /** The note's saved text. */
  text: string;
  workspaceId: string;
  files: WhiteboardFiles;
}

/**
 * A note shown as a wiki article inside a Page or Canvas card: the same
 * header, info box, lead, Contents and body as the Article view, sized to the
 * card. Read-only; entering the card edits the note in Markdown.
 */
export function ArticleCard({ path, text, workspaceId, files }: ArticleCardProps) {
  const article = useMemo(() => buildArticle(text, path), [text, path]);
  const ctx = useMemo<RichContext>(
    () => ({ basePath: path, workspaceId, files, definitions: () => ({}), open: () => {}, openExternal: () => {} }),
    [path, workspaceId, files],
  );
  const md = (source: string) => renderMarkdown(source, { boardPath: path, workspaceId, files });
  const contents = article.sections.length > 1 && <Contents sections={article.sections} />;
  return (
    <div className="article article--card" data-testid="card-article">
      <article className="article__page">
        <ArticleHeader article={article} />
        <div className="article__body rich-doc">
          <Infobox article={article} ctx={ctx} md={md} />
          {article.lead.trim() ? md(article.lead) : !article.rest.trim() && <p className="article__empty">This article is empty.</p>}
          {contents && <div className="article__inline-contents">{contents}</div>}
          {md(article.rest)}
        </div>
      </article>
    </div>
  );
}
