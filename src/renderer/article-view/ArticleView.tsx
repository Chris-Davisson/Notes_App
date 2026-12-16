import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { Reference } from '../../contracts/reference-index';
import type { ViewServices } from '../../contracts/view-renderers';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import { openExternal, openLink, resolveWiki, type RichContext } from '../rich-editor/context';
import { FileIcon } from '../styles/Icon';
import { renderMarkdown } from '../whiteboard-view/markdown';
import { buildArticle } from './build';
import { ArticleHeader, Contents, Infobox } from './parts';
import '../rich-editor/rich-doc.css';
import './article-view.css';

export interface ArticleViewProps {
  path: WsPath;
  services: ViewServices;
  viewKey: string;
  autoFocus: boolean;
  onReady(): void;
  /** The header's Edit button: back to the Markdown editor. */
  onEdit(): void;
}

/** Scroll offsets per tab, so switching tabs or views comes back to the same place. */
const scrollByTab = new Map<string, number>();

/**
 * Block: article-view (renderer). A note read as a wiki article: title,
 * summary and tags from its properties, an info box of the other properties,
 * the lead, a contents list, the body, and the notes that link here. Read-only
 * and built from the note's buffer on every change; Edit switches to Markdown.
 */
export function ArticleView({ path, services, viewKey, autoFocus, onReady, onEdit }: ArticleViewProps) {
  const { buffers, files, workspaceId } = services;
  const [text, setText] = useState(() => buffers.get(path)?.text ?? '');
  const [, setFilesVersion] = useState(0);
  const [incoming, setIncoming] = useState<WsPath[]>([]);
  const [current, setCurrent] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = () => setText(buffers.get(path)?.text ?? '');
    sync();
    return buffers.subscribe(path, (e) => {
      if (e.type === 'changed' || e.type === 'reloaded') sync();
    });
  }, [buffers, path]);

  // Wikilinks and images resolve against the file list; re-render when it changes.
  useEffect(() => files.subscribe(() => setFilesVersion((v) => v + 1)), [files]);

  useEffect(() => {
    let live = true;
    const load = () =>
      void api.invoke('refs:incoming', path).then((refs: Reference[]) => live && setIncoming(unique(refs.map((r) => r.source).filter((s) => s !== path))));
    load();
    const off = api.on('refs:changed', load);
    return () => {
      live = false;
      off();
    };
  }, [path]);

  const article = useMemo(() => buildArticle(text, path), [text, path]);
  const ctx = useMemo<RichContext>(
    () => ({ basePath: path, workspaceId, files, definitions: () => ({}), open: (p) => services.open(p), openExternal }),
    [path, workspaceId, files, services],
  );
  const md = (source: string) => renderMarkdown(source, { boardPath: path, workspaceId, files, links: true });

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el) el.scrollTop = scrollByTab.get(viewKey) ?? 0;
  }, [viewKey]);

  useEffect(() => {
    onReady();
    if (autoFocus) rootRef.current?.focus({ preventScroll: true });
    // Once per mount: the pane waits for the first paint only.
  }, []);

  const headings = useCallback(() => [...(bodyRef.current?.querySelectorAll<HTMLElement>('h1, h2, h3') ?? [])].filter((h) => !h.closest('.article__infobox')), []);

  const onScroll = () => {
    const root = rootRef.current;
    if (!root) return;
    scrollByTab.set(viewKey, root.scrollTop);
    const top = root.getBoundingClientRect().top + root.clientHeight * 0.2;
    let at = 0;
    headings().forEach((h, i) => {
      if (h.getBoundingClientRect().top <= top) at = i;
    });
    setCurrent(at);
  };

  const jump = (index: number) => {
    headings()[index]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const wiki = target.closest<HTMLElement>('.rich-wikilink[data-wiki]');
    if (wiki) {
      e.preventDefault();
      const hit = resolveWiki(files, wiki.dataset.wiki ?? '');
      if (hit.status === 'resolved') services.open(hit.path);
      return;
    }
    const link = target.closest<HTMLElement>('.rich-link[data-href]');
    if (link) {
      e.preventDefault();
      openLink(ctx, link.dataset.href ?? '');
    }
  };

  const contents = article.sections.length > 1 && (
    <Contents sections={article.sections} current={current} onJump={jump} />
  );

  return (
    <div ref={rootRef} className="article" data-testid="article-view" tabIndex={-1} onScroll={onScroll} onClick={onClick}>
      <div className="article__layout">
        {contents && <aside className="article__rail">{contents}</aside>}
        <article className="article__page">
          <ArticleHeader article={article} onEdit={onEdit} />

          <div ref={bodyRef} className="article__body rich-doc">
            <Infobox article={article} ctx={ctx} md={md} />
            {article.lead.trim() ? md(article.lead) : !article.rest.trim() && <p className="article__empty">This article is empty. Choose Edit to start writing.</p>}
            {contents && <div className="article__inline-contents">{contents}</div>}
            {md(article.rest)}
          </div>

          {incoming.length > 0 && (
            <footer className="article__backlinks" data-testid="article-backlinks">
              <h2>Linked from</h2>
              <ul>
                {incoming.map((p) => (
                  <li key={p}>
                    <button type="button" onClick={() => services.open(p)} title={p}>
                      <FileIcon path={p} />
                      <span>{wsBasename(p).replace(/\.(md|markdown|mdx)$/i, '')}</span>
                      {wsDirname(p) && <span className="article__backlink-folder">{wsDirname(p)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </footer>
          )}
        </article>
      </div>
    </div>
  );
}

const unique = <T,>(list: readonly T[]) => [...new Set(list)];
