import { type CSSProperties, type KeyboardEvent, type MouseEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Look, ViewRendererProps } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { readNote } from '../../shared/note-html/note';
import { openExternal, openLink, resolveWiki } from '../rich-editor/context';
import type { ReadingProps } from '../view-renderers/ReadingPane';
import { readingPlaces } from '../view-renderers/reading-places';
import { Backlinks } from './Backlinks';
import { Block, Contents, drawNote, fill, inPart, noteSlots } from './content';
import { useHighlights } from './highlights';
import { ImageViewer, type Picture, pictureAt } from './ImageViewer';
import { useReadingLayout } from './layout';
import { type Anchor, removeCover, removeImage, removeNote } from './margin';
import { focusMargin, holdMargin, moveMargin, onScreen } from './margin-keys';
import { MarginDialog } from './MarginDialog';
import { jumpTo, noteTrail } from './navigate';
import { PreferencesPanel, usePreferences } from './preferences';
import { usePreviews } from './previews';
import { useTaskMenu } from './task-menu';
import { templates } from './templates';
import '../rich-editor/rich-doc.css';
import './note-view.css';

/**
 * Block: note-view (renderer). A file in one of the looks: its HTML in the
 * template's slots, with contents, citations, links, pictures and the reading
 * place working the same in each. Margins, highlights, previews and AI tasks
 * are there when the template asks for them.
 */
export function NoteView({ path, look, viewKey, services, autoFocus, onReady, onEdit, source, editing, commit }: ViewRendererProps & ReadingProps & { look: Look }) {
  const { buffers, files, workspaceId } = services;
  const { layout, tools, slots } = templates[look];
  const has = (tool: string) => tools.has(tool);
  const store = readingPlaces(workspaceId);
  const settings = usePreferences(workspaceId);
  const { prefs } = settings;
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const [panel, setPanel] = useState<'appearance' | 'contents' | null>(null);
  const [adding, setAdding] = useState<{ anchor: Anchor; source: string } | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  /** The margin note opened on a narrow page, as `block:note`. */
  const [expanded, setExpanded] = useState('');
  const [trail] = useState(noteTrail);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** Where the margin shortcut was pressed. */
  const origin = useRef<HTMLElement | null>(null);
  const ids = useId();

  const note = useMemo(() => readNote(source, path), [source, path]);
  const drawn = useMemo(() => drawNote(note, { basePath: path, workspaceId, files, links: 'click', lines: true }), [note, path, workspaceId, files, version]);
  const { page, viewport, minutes, current } = useReadingLayout(store, path, viewKey, ready && settings.loaded, note.words, drawn);
  const highlights = useHighlights(store, path, page, has('highlights'), [drawn, prefs.images]);
  const previews = usePreviews(services);
  const { draft, setDraft } = highlights;

  const writable = buffers.get(path)?.state !== 'readOnly';
  const canChange = writable && note.markdown && !editing && has('margin');
  const edit = writable && !editing ? () => {
    setDraft(null);
    setPanel(null);
    onEdit();
  } : undefined;
  const tasks = useTaskMenu({ enabled: note.markdown && has('tasks'), services, path, note, source, edit: writable ? onEdit : undefined });

  useEffect(() => {
    let live = true;
    void store.ready().then(() => { if (live) setReady(true); });
    onReady();
    if (autoFocus) viewport.current?.focus({ preventScroll: true });
    const off = files.subscribe(() => setVersion(v => v + 1));
    return () => { live = false; off(); };
  }, [files, store]);

  useEffect(() => holdMargin(root.current!, () => {
    const from = document.activeElement;
    if (!from?.matches('.note-add-zone button')) origin.current = page.current!.contains(from) ? from as HTMLElement : null;
    setPanel(null);
    focusMargin(page.current!, viewport.current!);
  }), []);

  useEffect(() => {
    if (!panel) return;
    const dismiss = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) setPanel(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [panel]);

  // Keep the current section in sight in a long contents list beside the page.
  useEffect(() => {
    for (const nav of viewport.current!.querySelectorAll('.note-contents')) {
      const active = nav.querySelector('[aria-current]');
      if (!active || nav.scrollHeight <= nav.clientHeight) continue;
      const item = active.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (item.top < bounds.top) nav.scrollTop += item.top - bounds.top;
      if (item.bottom > bounds.bottom) nav.scrollTop += item.bottom - bounds.bottom;
    }
  }, [current]);

  const focusPage = () => viewport.current?.focus({ preventScroll: true });
  const change = (next: string) => {
    if (canChange && buffers.get(path)?.text === source) {
      commit(next);
      // Removing the focused control must leave Undo routed to this pane.
      focusPage();
    }
    setAdding(null);
  };
  /** Back from the + to the link, note or heading it was reached from. After adding, only when that needs no scrolling. */
  const leaveMargin = (added = false) => {
    const from = origin.current;
    origin.current = null;
    if (from?.isConnected && !(added && !onScreen(from, viewport.current!))) from.focus();
    else focusPage();
  };

  const wiki = (el: Element, pin: boolean, open = false) => {
    const link = el.closest<HTMLElement>('[data-wiki]');
    if (!link || (!pin && (previews.pinned || !link.closest('[data-prose]') || !getComputedStyle(page.current!).getPropertyValue('--beside')))) return;
    const hit = resolveWiki(files, link.dataset.wiki!);
    if (hit.status !== 'resolved') return;
    if (open || link.closest('.note-title') || !has('previews') || fileKindOf(hit.path) !== 'note') {
      if (pin) services.open(hit.path);
      return;
    }
    previews.show({ path: hit.path, block: Number(link.closest<HTMLElement>('[data-block]')?.dataset.block ?? -1), pinned: pin });
  };

  /** To the note beside this block, otherwise the one in the list at the end. */
  const openNote = (cited: HTMLElement) => {
    const id = cited.dataset.cite!;
    const find = (from: Element | null | undefined) => from?.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`);
    const block = cited.closest<HTMLElement>('[data-block]');
    if (find(block)) {
      const key = block!.dataset.block + ':' + id;
      flushSync(() => setExpanded(expanded === key ? '' : key));
    }
    const target = find(block) ?? find(page.current!.querySelector('.note-ends'));
    // Wide pages always show the note. Narrow ones may have just closed it.
    if (target?.getClientRects().length) trail.open(target, cited);
  };
  /** Return to the citation, reopening the note it sits in on a narrow page. */
  const leaveNote = () => {
    const from = trail.back();
    if (!from) return false;
    const parent = from.closest<HTMLElement>('[data-note]')?.dataset.note;
    flushSync(() => setExpanded(parent ? from.closest<HTMLElement>('[data-block]')?.dataset.block + ':' + parent : ''));
    from.focus();
    return true;
  };

  const click = (event: MouseEvent) => {
    const el = event.target as Element;
    if (!draft?.note && !el.closest('button') && window.getSelection()?.isCollapsed) setDraft(null);
    const remove = el.closest<HTMLButtonElement>('figure button.note-remove');
    if (remove) {
      const { start, end } = remove.dataset;
      change(start !== undefined && end !== undefined ? removeImage(source, Number(start), Number(end)) : removeCover(source));
      return;
    }
    const image = pictureAt(el);
    if (image) return setPicture(image);
    const cited = el.closest<HTMLElement>('[data-cite]');
    if (cited) return openNote(cited);
    if (el.closest('.note-return')) {
      const id = el.closest<HTMLElement>('[data-note]')!.dataset.note!;
      if (!leaveNote()) page.current!.querySelector<HTMLElement>(`[data-cite="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    if (el.closest('[data-wiki]')) return wiki(el, true, event.metaKey || event.ctrlKey);
    const href = el.closest<HTMLElement>('[data-href]')?.dataset.href;
    if (!note.markdown && href?.startsWith('#')) {
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch { /* Literal percent in an id. */ }
      const target = [...page.current!.querySelectorAll<HTMLElement>('[data-note-anchors]')]
        .find(el => (JSON.parse(el.dataset.noteAnchors!) as string[]).includes(id));
      if (target) jumpTo(target);
      else if (!id || id.toLowerCase() === 'top') viewport.current!.scrollTop = 0;
      return;
    }
    if (href) openLink({ basePath: path, files, workspaceId, definitions: () => ({}), open: services.open, openExternal }, href);
    else if (!previews.pinned && !el.closest('.note-preview')) previews.close();
  };
  const select = () => { if (ready && !editing && highlights.select()) setPanel(null); };

  const keyDown = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.matches('.note-add-zone button') && ['ArrowDown', 'ArrowUp', 'Escape'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') leaveMargin();
      else moveMargin(page.current!, el, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (draft) setDraft(null);
      else if (panel) setPanel(null);
      else if (leaveNote()) return;
      else previews.close();
      focusPage();
    } else if (e.key === 'Enter' && el.matches('[role=link]')) el.click();
  };

  const contents = (title: boolean, heading?: string, smooth = false) => {
    const sections = title ? [{ title: note.title, depth: 1, block: -1 }, ...note.sections] : note.sections;
    return sections.length > 1 && <Contents sections={sections} current={current} heading={heading} jump={block => {
      setPanel(null);
      const target = page.current!.querySelector<HTMLElement>(`[data-block="${block}"] :is(h1, h2, h3)`);
      if (target) jumpTo(target, smooth);
      if (block === -1) viewport.current!.scrollTop = 0;
    }} />;
  };

  const sideNotes = ({ node, notes, cites }: typeof note.blocks[number], i: number) =>
    notes.map(id => {
      const count = cites.get(id) ?? 0;
      const label = count <= 1 ? 'Remove side note' : `Remove ${count === 2 ? 'both' : count} references in this block`;
      return (
        <div key={id} className="note-footnote" tabIndex={-1} data-note={id} data-expanded={expanded === i + ':' + id}>
          <b>{note.notes.get(id)!.number}</b> {drawn.notes.get(id)}
          {canChange && count > 0 && <button type="button" className="note-remove" aria-label={label} title={label}
            onClick={() => change(removeNote(source, id, node.at!))}>×</button>}
        </div>
      );
    });

  // A page of nothing but pictures keeps them in the text.
  const sideImages = has('margin') && prefs.images === 'side' && note.blocks.some(block => !block.figures);
  const block = (i: number) => {
    const { node, figures, notes } = note.blocks[i]!;
    const side = sideImages && figures;
    const marks = highlights.in(i);
    const showPreview = previews.block === i;
    const beside = has('margin') ? notes : [];
    const { at } = node;
    const anchor = canChange && at && node.tag === 'p' ? { start: at.start, end: at.start + source.slice(at.start, at.end).trimEnd().length } : undefined;
    return (
      <Block key={i} index={i} note={note} live id={ids + i}
        before={anchor && (
          <div className="note-add-zone">
            <button type="button" tabIndex={-1} title="Add to margin" aria-label="Add to margin" aria-describedby={ids + i} onClick={event => {
              if (event.detail) origin.current = null;
              setDraft(null);
              setAdding({ anchor, source });
            }}>+</button>
          </div>
        )}
        after={(side || beside.length > 0 || marks.length > 0 || showPreview) && (
          <aside className="note-margin">
            {side && drawn.blocks[i]}
            {showPreview && (previews.pinned ? <div className="note-inline-pin">{previews.card}</div> : previews.card)}
            {beside.length > 0 && sideNotes(note.blocks[i]!, i)}
            {marks.map(mark => highlights.entry(mark, () => setPanel(null)))}
          </aside>
        )}>
        {!side && drawn.blocks[i]}
      </Block>
    );
  };

  const simple = noteSlots(note, drawn, true);
  const lost = highlights.in(-1);
  const busy = Boolean(draft);
  const toggle = (name: 'appearance' | 'contents') => () => setPanel(panel === name ? null : name);
  const filled = fill(layout, {
    ...simple,
    title: attrs => (
      <>
        {simple.title!(attrs)}
        {has('margin') && !!note.titleBlock?.notes.length && (
          <aside className="note-margin">{sideNotes(note.titleBlock, -1)}</aside>
        )}
      </>
    ),
    cover: attrs => {
      const cover = simple.cover!(attrs);
      return cover && sideImages ? <aside className="note-margin">{cover}</aside> : cover;
    },
    contents: attrs => contents('title' in attrs, attrs.heading, 'smooth' in attrs),
    pinned: () => previews.pinned && <div className="note-pinned">{previews.card}</div>,
    edit: () => edit && <button type="button" className="note-edit" title="Edit this note" onClick={edit}>Edit</button>,
    backlinks: ({ heading }) => <Backlinks path={path} open={services.open} heading={heading} />,
    body: ({ part }) => (
      <>
        {!note.blocks.length && part !== 'rest' && (edit
          ? <button className="note-empty" data-field="empty" onClick={edit}>Start writing</button>
          : <p className="note-empty">There is nothing to read here.</p>)}
        {inPart(note, part).map(block)}
        {part !== 'lead' && lost.length > 0 && <footer className="note-lost">Highlights from earlier text{lost.map(mark => highlights.entry(mark, () => setPanel(null)))}</footer>}
      </>
    ),
    bar: ({ show = 'contents place time edit appearance' }) => {
      const items = show.split(' ');
      return (
        <div ref={bar} className="note-bar">
          {items.includes('contents') && <button disabled={busy} aria-label="Table of contents" aria-expanded={panel === 'contents'} onClick={toggle('contents')}>☰</button>}
          <span className="note-place">{items.includes('place') && (note.sections.find(s => s.block === current)?.title ?? note.title)}</span>
          {items.includes('time') && prefs.time && <span className="note-time">{minutes ? minutes + ' min left' : 'Finished'}</span>}
          {items.includes('edit') && edit && <button disabled={busy} title="Edit this note" onClick={edit}>Edit</button>}
          {items.includes('appearance') && <button disabled={busy} title="Appearance" aria-label="Appearance" aria-expanded={panel === 'appearance'} onClick={toggle('appearance')}>Aa</button>}
          {panel && <div className={'note-popover is-' + panel}>{panel === 'contents' ? contents(true) : <PreferencesPanel {...settings} />}</div>}
        </div>
      );
    },
  }, {
    ref: viewport, tabIndex: 0, onMouseLeave: () => { if (!previews.pinned) previews.close(); },
  }, {
    ref: page, onClick: click, onDoubleClick: () => { setDraft(null); setPanel(null); },
    ...(has('previews') ? { onMouseOver: (e: MouseEvent) => wiki(e.target as Element, false), onFocus: e => wiki(e.target, false) } : {}),
    ...(has('highlights') ? { onMouseUp: select, onKeyUp: e => { if (e.shiftKey) select(); } } : {}),
  });

  return (
    <div ref={root} className={`note look-${look}`} data-testid={look + '-view'} data-change={canChange}
      {...(slots.has('bar') ? { 'data-paper': prefs.paper, 'data-type': prefs.type } : {})}
      style={{
        '--note-size': prefs.size / 20, '--leading': prefs.spacing, '--measure': prefs.width + 'ch',
        '--letters': prefs.letters / 100 + 'em', '--words': prefs.words / 100 + 'em',
      } as CSSProperties}
      onKeyDown={keyDown} onContextMenu={tasks.open}>
      {adding && adding.source === source && canChange && <MarginDialog files={files} path={path} source={source} anchor={adding.anchor}
        close={() => setAdding(null)} apply={next => { change(next); leaveMargin(true); }} />}
      {picture && <ImageViewer picture={picture} close={() => setPicture(null)} />}
      {highlights.form}
      {filled}
      {tasks.menu}
    </div>
  );
}
