import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type ArticlePartTarget, type LlmConfig, type LlmTask, tasksWithModel } from '../../contracts/llm';
import type { WsPath } from '../../contracts/paths';
import type { Reference } from '../../contracts/reference-index';
import type { ViewServices } from '../../contracts/view-renderers';
import { normalizeVisibleText } from '../../shared/llm/insert';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import { openExternal, openLink, resolveWiki, type RichContext } from '../rich-editor/context';
import { FileIcon } from '../styles/Icon';
import type { ReadingProps } from '../view-renderers/ReadingPane';
import { renderMarkdown } from '../whiteboard-view/markdown';
import { buildArticle } from './build';
import { jumpTo, noteTrail } from './navigate';
import { articleBody, ArticleHeader, Contents, Infobox } from './parts';
import '../rich-editor/rich-doc.css';
import './article-view.css';

export interface ArticleViewProps extends ReadingProps {
  path: WsPath;
  services: ViewServices;
  viewKey: string;
  autoFocus: boolean;
  onReady(): void;
}

interface ArticleMenuState {
  x: number;
  y: number;
  target: ArticlePartTarget;
  label: string;
  snippet: string;
  selection: string;
}

/** Scroll offsets per tab, so switching tabs or views comes back to the same place. */
const scrollByTab = new Map<string, number>();

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

/**
 * Inspects where inside `.article` a right-click landed so generated SVGs and
 * Markdown snippets insert into the exact section, paragraph, lead, or infobox.
 */
/** A task the menu offers: selection tasks only with a selection. */
const offered = (task: LlmTask, selection: string) => task.kind !== 'replace-selection' || Boolean(selection);

function detectClickedPart(
  targetEl: HTMLElement,
  bodyEl: HTMLElement | null,
  fallbackLead: string,
  fallbackBody: string,
): { target: ArticlePartTarget; label: string; snippet: string } {
  if (targetEl.closest('.article__header, .article__infobox')) {
    return {
      target: { kind: 'infobox' },
      label: 'Article infobox',
      snippet: fallbackLead || fallbackBody.slice(0, 2400),
    };
  }

  if (bodyEl && bodyEl.contains(targetEl)) {
    const children = [...bodyEl.children] as HTMLElement[];
    let direct: HTMLElement | null = targetEl;
    while (direct && direct.parentElement !== bodyEl) direct = direct.parentElement;

    if (direct && !direct.classList.contains('article__infobox') && !direct.classList.contains('article__inline-contents')) {
      const idx = children.indexOf(direct);
      let headingIdx = -1;
      for (let i = idx; i >= 0; i--) {
        const el = children[i]!;
        if (HEADING_TAGS.has(el.tagName)) {
          headingIdx = i;
          break;
        }
      }

      if (headingIdx >= 0) {
        const headingEl = children[headingIdx]!;
        const headingText = headingEl.textContent?.trim() ?? '';
        const normWanted = normalizeVisibleText(headingText);
        let occurrence = 0;
        for (let i = 0; i < headingIdx; i++) {
          const el = children[i]!;
          if (HEADING_TAGS.has(el.tagName) && normalizeVisibleText(el.textContent ?? '') === normWanted) {
            occurrence++;
          }
        }

        // Gather visible text for this section up to the next heading.
        const sectionParts: string[] = [headingText];
        for (let i = headingIdx + 1; i < children.length; i++) {
          const el = children[i]!;
          if (HEADING_TAGS.has(el.tagName)) break;
          if (el.classList.contains('article__infobox') || el.classList.contains('article__inline-contents')) continue;
          const t = el.textContent?.trim();
          if (t) sectionParts.push(t);
        }

        const clickedHeading = direct === headingEl;
        const blockEl = clickedHeading ? null : targetEl.closest<HTMLElement>('p, li, blockquote, pre, tr') ?? direct;
        const blockText = blockEl?.textContent?.trim() || undefined;

        return {
          target: {
            kind: 'section',
            sectionHeading: headingText,
            headingOccurrence: occurrence,
            clickedHeading,
            ...(blockText ? { blockText } : {}),
          },
          label: headingText ? `Section "${headingText}"` : 'Section',
          snippet: sectionParts.join('\n\n') || fallbackBody.slice(0, 2400),
        };
      }

      const blockEl = targetEl.closest<HTMLElement>('p, li, blockquote, pre') ?? direct;
      const blockText = blockEl?.textContent?.trim() || undefined;
      return {
        target: { kind: 'lead', ...(blockText ? { blockText } : {}) },
        label: 'Article lead',
        snippet: fallbackLead || fallbackBody.slice(0, 2400),
      };
    }
  }

  return {
    target: { kind: 'lead' },
    label: 'Article',
    snippet: fallbackLead || fallbackBody.slice(0, 2400),
  };
}

/**
 * Block: article-view (renderer). A note read as a wiki article: title,
 * summary and tags from its properties, an info box of the other properties,
 * the lead, a contents list, the body, and the notes that link here. The editor shares the live buffer with the page.
 */
export function ArticleView({ path, services, viewKey, autoFocus, onReady, onEdit, source: text, editing }: ArticleViewProps) {
  const { buffers, files, workspaceId } = services;
  const [filesVersion, setFilesVersion] = useState(0);
  const [incoming, setIncoming] = useState<WsPath[]>([]);
  const [current, setCurrent] = useState(0);
  const [llmConfig, setLlmConfig] = useState<LlmConfig | null>(null);
  const [menu, setMenu] = useState<ArticleMenuState | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [trail] = useState(noteTrail);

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

  useEffect(() => {
    let live = true;
    void api.invoke('llm:getConfig').then((cfg) => live && setLlmConfig(cfg)).catch(() => {});
    const off = api.on('llm:changed', (cfg) => live && setLlmConfig(cfg));
    return () => {
      live = false;
      off();
    };
  }, []);

  // Dismiss the right-click menu on outside click, Escape, or scroll.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  // Keep the context menu inside the window viewport.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(0, window.innerWidth - rect.width);
    const maxY = Math.max(0, window.innerHeight - rect.height);
    if (rect.left > maxX) el.style.left = `${maxX}px`;
    if (rect.top > maxY) el.style.top = `${maxY}px`;
  }, [menu]);

  const article = useMemo(() => buildArticle(text, path), [text, path]);
  const ctx = useMemo<RichContext>(
    () => ({ basePath: path, workspaceId, files, definitions: () => ({}), open: (p) => services.open(p), openExternal }),
    [path, workspaceId, files, services],
  );
  const body = useMemo(() => articleBody(article, { boardPath: path, workspaceId, files }), [article, path, workspaceId, files, filesVersion]);
  const md = (source: string) => renderMarkdown(source, { boardPath: path, workspaceId, files, links: true });
  const writable = buffers.get(path)?.state !== 'readOnly';

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el) el.scrollTop = scrollByTab.get(viewKey) ?? 0;
  }, [viewKey]);

  useEffect(() => {
    onReady();
    if (autoFocus) rootRef.current?.focus({ preventScroll: true });
    // Once per mount: the pane waits for the first paint only.
  }, []);

  const headings = useCallback(() => [...(bodyRef.current?.querySelectorAll<HTMLElement>(':scope > :is(h1, h2, h3)') ?? [])], []);

  const onScroll = () => {
    if (menu) setMenu(null);
    const root = rootRef.current;
    if (!root) return;
    scrollByTab.set(viewKey, root.scrollTop);
    const top = root.getBoundingClientRect().top + root.clientHeight * 0.2;
    let at = 0;
    const all = headings();
    all.forEach((h, i) => {
      if (h.getBoundingClientRect().top <= top) at = i;
    });
    // A short last section never reaches the line above.
    if (root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop < 1) at = Math.max(0, all.length - 1);
    setCurrent(at);
  };

  const jump = (index: number) => {
    const heading = headings()[index];
    if (heading) jumpTo(heading, true);
  };

  const onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const cited = target.closest<HTMLElement>('[data-footnote]');
    if (cited) {
      const note = rootRef.current?.querySelector<HTMLElement>(`[data-note="${cited.dataset.footnote}"]`);
      if (note) trail.open(note, cited);
      return;
    }
    if (target.closest('.article__return')) {
      const number = target.closest<HTMLElement>('[data-note]')?.dataset.note;
      (trail.back() ?? rootRef.current?.querySelector<HTMLElement>(`[data-footnote="${number}"]`))?.focus();
      return;
    }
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

  const onContextMenu = (e: MouseEvent) => {
    const selection = window.getSelection()?.toString().trim() ?? '';
    // Nothing to offer here (no model, or only selection tasks and no selection): keep the native menu (Copy).
    if (!services.runLlmTask || !tasksWithModel(llmConfig).some((task) => offered(task, selection))) return;
    e.preventDefault();
    e.stopPropagation();
    const targetEl = e.target as HTMLElement;
    const leadSummary = [article.head.summary, article.lead].filter(Boolean).join('\n\n');
    const detected = detectClickedPart(targetEl, bodyRef.current, leadSummary, text);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      target: detected.target,
      label: detected.label,
      snippet: detected.snippet,
      selection,
    });
  };

  const triggerTask = (task: LlmTask, overrideTarget?: ArticlePartTarget, overrideLabel?: string) => {
    if (!menu || !services.runLlmTask) return;
    const target = overrideTarget ?? menu.target;
    const label = overrideLabel ?? menu.label;
    const fullContext = task.kind === 'frontmatter' ? text.slice(0, 6000) : menu.snippet;
    services.runLlmTask({
      path,
      taskId: task.id,
      target,
      targetLabel: label,
      context: {
        title: article.title,
        part: target.kind,
        ...(target.sectionHeading ? { section: target.sectionHeading } : {}),
        text: fullContext,
        ...(menu.selection ? { selection: menu.selection } : {}),
      },
    });
    setMenu(null);
  };

  const contents = article.sections.length > 1 && (
    <Contents sections={article.sections} current={current} onJump={jump} />
  );

  const tasks = tasksWithModel(llmConfig);
  const primarySvgTask = tasks.find((t) => t.kind === 'svg-icon');
  const visibleTasks = tasks.filter((t) => offered(t, menu?.selection ?? ''));

  return (
    <div
      ref={rootRef}
      className="article"
      data-testid="article-view"
      tabIndex={0}
      onScroll={onScroll}
      onClick={onClick}
      onKeyDown={e => {
        if (e.key === 'Enter' && (e.target as Element).matches('[role=link]')) (e.target as HTMLElement).click();
        if (e.key === 'Escape') trail.back()?.focus();
      }}
      onContextMenu={onContextMenu}
    >
      <div className="article__layout">
        {contents && <aside className="article__rail">{contents}</aside>}
        <article className="article__page">
          <ArticleHeader editable={writable} article={article} {...(writable && !editing ? { onEdit } : {})} />

          <div ref={bodyRef} className="article__body rich-doc">
            <Infobox editable={writable} article={article} ctx={ctx} md={md} animate />
            {body.lead.length ? body.lead : !body.rest.length && <p className="article__empty" data-field="empty">This article is empty. Choose Edit to start writing.</p>}
            {contents && <div className="article__inline-contents">{contents}</div>}
            {body.rest}
          </div>

          {body.references.length > 0 && <section className="article__backlinks article__references">
            <h2>Footnotes</h2>
            <ol>{body.references}</ol>
          </section>}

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

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="article-menu"
            role="menu"
            data-testid="article-context-menu"
            style={{ left: menu.x, top: menu.y }}
          >
            <div className="article-menu__header">
              <span className="article-menu__target">{menu.label}</span>
              <span className="article-menu__model">{llmConfig?.model || 'Per-task models'}</span>
            </div>

            {menu.selection && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="article-menu__item"
                  onClick={() => {
                    void api.invoke('bundle:copy', menu.selection);
                    setMenu(null);
                  }}
                >
                  Copy selection
                </button>
                <div className="article-menu__sep" />
              </>
            )}

            {visibleTasks.map((task) => {
              const suffix =
                task.kind === 'svg-icon' || task.kind === 'svg-cycle'
                  ? menu.target.kind === 'infobox'
                    ? ' → Infobox'
                    : ' here'
                  : '';
              return (
                <button
                  key={task.id}
                  type="button"
                  role="menuitem"
                  className="article-menu__item"
                  data-testid={`article-menu-task-${task.id}`}
                  onClick={() => triggerTask(task)}
                >
                  <span>{`${task.name}${suffix}`}</span>
                </button>
              );
            })}

            {primarySvgTask && menu.target.kind !== 'infobox' && (
              <button
                type="button"
                role="menuitem"
                className="article-menu__item"
                data-testid="article-menu-infobox-icon"
                onClick={() => triggerTask(primarySvgTask, { kind: 'infobox' }, 'Article infobox')}
              >
                <span>{`${primarySvgTask.name} → Infobox`}</span>
              </button>
            )}

            <div className="article-menu__sep" />
            <button
              type="button"
              role="menuitem"
              disabled={!writable}
              className="article-menu__item"
              onClick={() => {
                setMenu(null);
                onEdit();
              }}
            >
              Edit note
            </button>
            {services.openLlmSettings && (
              <button
                type="button"
                role="menuitem"
                className="article-menu__item"
                data-testid="article-menu-configure-llm"
                onClick={() => {
                  setMenu(null);
                  services.openLlmSettings?.();
                }}
              >
                Configure Local LLM &amp; Tasks…
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

const unique = <T,>(list: readonly T[]) => [...new Set(list)];
