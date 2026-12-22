import { type CSSProperties, type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewRendererProps } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { fileKindOf } from '../../shared/file-kind';
import { wsBasename } from '../../shared/workspace-path';
import { api } from '../ipc';
import { openExternal, openLink, resolveWiki } from '../rich-editor/context';
import type { ReadingProps } from '../view-renderers/ReadingPane';
import { type Annotation, readingPlaces } from '../view-renderers/reading-places';
import { capture, markPassages } from './annotations';
import { buildBook, excerpt } from './book';
import { ImageViewer, type Picture, pictureAt } from './ImageViewer';
import { useReadingLayout } from './layout';
import { PreferencesPanel, usePreferences } from './preferences';
import '../rich-editor/rich-doc.css';
import './reader.css';

interface Preview {
  path: WsPath;
  block: number;
  pinned: boolean;
}

const empty: readonly Annotation[] = [];

export function ReaderView({ path, services, autoFocus, onReady, onEdit, source: text, editing }: ViewRendererProps & ReadingProps) {
  const { buffers, files, workspaceId } = services;
  const store = readingPlaces(workspaceId);
  const [ready, setReady] = useState(false);
  const settings = usePreferences(workspaceId);
  const { prefs } = settings;
  const [panel, setPanel] = useState<'appearance' | 'contents' | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [expanded, setExpanded] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [snippet, setSnippet] = useState('');
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [positions, setPositions] = useState(new Map<string, number>());
  const [version, setVersion] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const annotations = useSyncExternalStore(store.subscribe, () => store.get(path).annotations ?? empty);
  const book = useMemo(() => buildBook(text, { boardPath: path, files, workspaceId }), [text, path, files, workspaceId, version]);
  const sections = useMemo(() => new Set(book.sections.map(s => s.block)), [book]);
  const { page, viewport, minutes, current } = useReadingLayout(store, path, ready && settings.loaded, book.words, book);

  useEffect(() => {
    let live = true;
    void store.ready().then(() => { if (live) setReady(true); });
    onReady();
    if (autoFocus) viewport.current?.focus({ preventScroll: true });
    const off = files.subscribe(() => setVersion(v => v + 1));
    return () => { live = false; off(); };
  }, [files, store]);

  useLayoutEffect(() => {
    if (!annotations.length) return;
    const marks = markPassages(page.current!, annotations);
    setPositions(marks.positions);
    return marks.clear;
  }, [book, annotations]);

  useEffect(() => {
    if (!panel) return;
    const dismiss = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) setPanel(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [panel]);

  useEffect(() => {
    const nav = viewport.current?.querySelector('.reader-rail nav');
    const active = nav?.querySelector('[aria-current]');
    if (!nav || !active) return;
    const item = active.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    if (item.top < bounds.top) nav.scrollTop += item.top - bounds.top;
    if (item.bottom > bounds.bottom) nav.scrollTop += item.bottom - bounds.bottom;
  }, [current]);

  const target = preview?.path;
  useEffect(() => {
    if (!target) return;
    let live = true;
    const bytes = behavior('cardPreviewBytes');
    const buffer = buffers.get(target);
    if (buffer) setSnippet(excerpt(buffer.text.slice(0, bytes)));
    else {
      setSnippet('Loading…');
      void api.invoke('fs:readPreview', target, bytes).then(result => {
        if (live) setSnippet(result.ok ? excerpt(result.text) : 'Preview unavailable');
      }).catch(() => { if (live) setSnippet('Preview unavailable'); });
    }
    return () => { live = false; };
  }, [target, buffers]);

  const writable = buffers.get(path)?.state !== 'readOnly';
  const sideImages = prefs.images === 'side' && book.blocks.some(block => !block.illustrated);
  const edit = () => {
    if (!writable) return;
    setDraft(null);
    setPanel(null);
    onEdit();
  };

  const wiki = (el: Element, pin: boolean, open = false) => {
    const link = el.closest<HTMLElement>('[data-wiki]');
    if (!link || (!pin && (preview?.pinned || !link.closest('[data-prose]')))) return;
    if (!pin && !viewport.current?.querySelector<HTMLElement>('.reader-rail')?.offsetWidth) return;
    const hit = resolveWiki(files, link.dataset.wiki!);
    if (hit.status !== 'resolved') return;
    if (open || fileKindOf(hit.path) !== 'note') {
      if (pin) services.open(hit.path);
      return;
    }
    const block = Number(link.closest<HTMLElement>('[data-block]')?.dataset.block ?? -1);
    if (preview?.path === hit.path && preview.block === block && preview.pinned === pin) return;
    setPreview({ path: hit.path, block, pinned: pin });
  };
  const click = (event: MouseEvent) => {
    const el = event.target as Element;
    if (!draft?.note && !el.closest('button') && window.getSelection()?.isCollapsed) setDraft(null);
    if (el.closest('.inline-passage')) return;
    const image = pictureAt(el);
    if (image) {
      setPicture(image);
      return;
    }
    const ref = el.closest<HTMLElement>('[data-ref]');
    if (ref) {
      const block = ref.closest<HTMLElement>('[data-block]')!;
      const id = block.dataset.block + ':' + ref.dataset.ref;
      setExpanded(expanded === id ? '' : id);
      return;
    }
    if (el.closest('[data-wiki]')) wiki(el, true, event.metaKey || event.ctrlKey);
    else {
      const href = el.closest<HTMLElement>('[data-href]')?.dataset.href;
      if (href) openLink({ basePath: path, files, workspaceId, definitions: () => ({}), open: services.open, openExternal }, href);
      else if (!preview?.pinned && !el.closest('.reader-preview')) setPreview(null);
    }
  };

  const save = (remove = false) => {
    if (!draft) return;
    const next = annotations.filter(item => item.id !== draft.id);
    if (!remove) next.push(draft);
    store.setAnnotations(path, next);
    setDraft(null);
    window.getSelection()?.removeAllRanges();
  };
  const select = () => {
    const selection = window.getSelection();
    if (editing || !ready || !selection?.rangeCount || selection.isCollapsed) return;
    const mark = capture(page.current!, selection.getRangeAt(0));
    if (mark && !draft?.note) { setDraft(mark); setPanel(null); }
  };
  const contents = (
    <nav aria-label="Reader contents">
      {book.sections.map(({ title, block, depth }) => (
        <button key={block} aria-current={current === block ? 'location' : undefined} data-depth={depth} onClick={() => {
          setPanel(null);
          if (block === -1) viewport.current!.scrollTop = 0;
          else page.current?.querySelector(`[data-block="${block}"]`)?.scrollIntoView({ block: 'start' });
          viewport.current?.focus({ preventScroll: true });
        }}>{title}</button>
      ))}
    </nav>
  );

  const previewCard = preview && (
    <div className="reader-preview">
      <strong>{wsBasename(preview.path).replace(/\.[^.]+$/, '')}</strong>
      <div>{snippet}</div>
      <button onClick={() => services.open(preview.path)}>Open note</button>
      {!preview.pinned && <button onClick={() => setPreview({ ...preview, pinned: true })}>Pin</button>}
      <button onClick={() => setPreview(null)}>Close</button>
    </div>
  );
  const annotation = (item: Annotation) => (
    <button className="reader-annotation" key={item.id} title="Edit highlight" onClick={() => { setPanel(null); setDraft(item); }}>
      {item.note || item.quote}
    </button>
  );
  const grouped = new Map<number, Annotation[]>();
  for (const item of annotations) {
    const index = positions.get(item.id) ?? -1;
    if (!grouped.has(index)) grouped.set(index, []);
    grouped.get(index)!.push(item);
  }
  const existing = annotations.some(item => item.id === draft?.id);
  return (
    <div className="reader" data-paper={prefs.paper} data-type={prefs.type} data-testid="reader-view"
      style={{
        '--reader-size': prefs.size / 20, '--leading': prefs.spacing, '--measure': prefs.width + 'ch',
        '--letters': prefs.letters / 100 + 'em', '--words': prefs.words / 100 + 'em',
      } as CSSProperties}
      onKeyDown={e => {
        if ((e.target as Element).closest('.inline-passage')) return;
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (draft) setDraft(null);
          else if (panel) setPanel(null);
          else setPreview(null);
          viewport.current?.focus({ preventScroll: true });
        }
        if (e.key === 'Enter' && (e.target as Element).matches('[role=link]')) (e.target as HTMLElement).click();
      }}>
      {picture && <ImageViewer picture={picture} close={() => setPicture(null)} />}
      <div ref={bar} className="reader-bar">
        <button disabled={Boolean(draft)} aria-label="Table of contents" aria-expanded={panel === 'contents'} onClick={() => setPanel(panel === 'contents' ? null : 'contents')}>☰</button>
        <span className="reader-location">{book.sections.find(s => s.block === current)?.title}</span>
        {prefs.time && <span className="reader-time">{minutes ? minutes + ' min left' : 'Finished'}</span>}
        {writable && !editing && <button disabled={Boolean(draft)} title="Edit this note" onClick={edit}>Edit</button>}
        <button disabled={Boolean(draft)} title="Reader appearance" aria-label="Reader appearance" aria-expanded={panel === 'appearance'} onClick={() => setPanel(panel === 'appearance' ? null : 'appearance')}>Aa</button>
        {panel && <div className={'reader-popover is-' + panel}>{panel === 'contents' ? contents : <PreferencesPanel {...settings} />}</div>}
      </div>
      {draft && (
        <form className="reader-popover reader-draft" onSubmit={e => { e.preventDefault(); save(); }}>
          <q>{draft.quote}</q>
          <textarea aria-label="Margin note" placeholder="Add a margin note (optional)" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />
          <button type="submit">{existing ? 'Save' : 'Highlight'}</button>
          <button type="button" onClick={() => setDraft(null)}>Cancel</button>
          {existing && <button type="button" onClick={() => save(true)}>Remove</button>}
        </form>
      )}
      <div ref={viewport} className="reader-scroll" tabIndex={0} onMouseLeave={() => { if (!preview?.pinned) setPreview(null); }}>
        <div className="reader-layout">
          <div className="reader-rail">
            {preview?.pinned && <div className="reader-pinned">{previewCard}</div>}
            {book.sections.length > 1 && contents}
          </div>
          <article className="reader-page rich-doc" ref={page} onClick={click}
            onMouseOver={e => wiki(e.target as Element, false)}
            onFocus={e => wiki(e.target, false)}
            onMouseUp={select} onKeyUp={e => { if (e.shiftKey) select(); }}
            onDoubleClick={() => { setDraft(null); setPanel(null); }}>
            <header data-block="-1" data-section="">
              <h1 data-field="title" data-heading-line={book.line}>{book.title}</h1>
              {book.summary && <div className="reader-summary" data-field="summary">{book.summary}</div>}
              {sideImages && book.cover ? <aside className="reader-margin">{book.cover}</aside> : book.cover}
            </header>
            {!book.blocks.length && writable && <button data-field="empty" onClick={edit}>Start writing</button>}
            {book.blocks.map((block, i) => {
              const side = sideImages && block.illustrated;
              const showPreview = preview?.block === i;
              return (
                <div key={i} data-block={i} data-section={sections.has(i) ? '' : undefined} data-source-line={block.line}>
                  {!side && <div data-prose={i} className={block.wide ? 'reader-wide' : undefined}>{block.content}</div>}
                  {(side || block.refs.length > 0 || grouped.has(i) || showPreview) && (
                    <aside className="reader-margin">
                      {side && block.content}
                      {showPreview && (preview.pinned ? <div className="reader-inline-pin">{previewCard}</div> : previewCard)}
                      {block.refs.map(id => (
                        <div key={id} className="reader-footnote" data-expanded={expanded === i + ':' + id}>
                          <b>{book.ids.get(id)}</b> {book.notes.get(id)}
                        </div>
                      ))}
                      {grouped.get(i)?.map(annotation)}
                    </aside>
                  )}
                </div>
              );
            })}
            {grouped.has(-1) && <footer>Highlights from earlier text{grouped.get(-1)?.map(annotation)}</footer>}
          </article>
        </div>
      </div>
    </div>
  );
}
