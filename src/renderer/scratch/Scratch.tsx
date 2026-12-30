import { scratchLifetime } from '../../contracts/scratch';
import { lineDiff } from '../conflict-bar/line-diff';
import { api } from '../ipc';
import { keep } from './keep';
import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { EditorView, keymap, placeholder, drawSelection } from '@codemirror/view';
import type { CommandRegistry } from '../../contracts/command-palette';
import { behavior } from '../../shared/config';
import { exactText, source, insertExact } from '../markdown-view/exact';
import { passage, stablePreview } from '../markdown-view/stable';
import { ScratchSession, sessions } from './session';
import '../markdown-view/markdown-view.css';
import './scratch.css';

function scratchClipboard(store: ScratchSession, margin = false) {
  function copy(e: ClipboardEvent, v: EditorView) {
    if (!e.clipboardData || v.state.selection.main.empty) return false;
    const range = v.state.selection.main;
    const selection = margin
      ? { from: range.from, to: range.to, plain: source(v.state, range.from, range.to), html: '' }
      : passage(v.state);
    e.preventDefault();
    e.clipboardData.setData('text/plain', selection.plain);
    if (selection.html) e.clipboardData.setData('text/html', selection.html);
    if (e.type === 'cut') {
      v.dispatch({
        changes: { from: selection.from, to: selection.to },
        selection: { anchor: selection.from },
        userEvent: 'delete.cut',
        scrollIntoView: true,
      });
    } else if (e.isTrusted) store.change(true);
    return true;
  }
  return EditorView.domEventHandlers({
    paste(e, v) {
      if (!e.clipboardData) return false;
      e.preventDefault();
      const text = e.clipboardData.getData('text/plain');
      if (text) v.dispatch(insertExact(v.state, text));
      return true;
    },
    copy,
    cut: copy,
  });
}

export function Scratch({
  session,
  registry,
  refresh,
}: {
  refresh: () => Promise<unknown>;
  session: string;
  registry: CommandRegistry;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [store, resetStore] = useState(() => new ScratchSession(session, setError));
  const previous = useRef<HTMLElement | null>(null);
  const load = (target?: string | null) => {
    setBusy(true);
    void store
      .load(target)
      .then(
        () => {
          setReady(store.page.lease);
          setError(false);
        },
        () => setError(true),
      )
      .finally(() => setBusy(false));
  };
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await store.leave();
    } catch {
      setError(true);
      return;
    } finally {
      setBusy(false);
    }
    resetStore(new ScratchSession(session, setError));
    setReady('');
    setOpen(false);
    previous.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      const e = event.target;
      if (!open && e instanceof HTMLElement && !e.closest('.palette,[data-testid="toggle-scratch"]')) previous.current = e;
    };
    document.addEventListener('focusin', remember);
    const off = registry.register([
      {
        id: 'toggleScratch',
        title: 'Toggle Scratch',
        run: () => {
          if (open) void close();
          else {
            setOpen(true);
            if (!ready) load();
          }
        },
      },
    ]);
    return () => {
      off();
      document.removeEventListener('focusin', remember);
    };
  }, [registry, open, ready, busy, store]);
  useEffect(
    () => () => {
      sessions.delete(session);
    },
    [session],
  );
  if (!open) return null;
  if (!ready)
    return (
      <aside className="scratch">
        {error ? <button onClick={() => load()}>Retry opening Scratch</button> : 'Opening Scratch…'}
        <button onClick={close}>Close</button>
      </aside>
    );
  return <Panel key={ready} refresh={refresh} store={store} close={close} error={error} busy={busy} load={load} />;
}

function Panel({
  store,
  close,
  error,
  busy,
  load,
  refresh,
}: {
  refresh: () => Promise<unknown>;
  busy: boolean;
  load: (id: string | null) => void;
  store: ScratchSession;
  close: () => void;
  error: boolean;
}) {
  const { draft } = store.page;
  const [compare, setCompare] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [keepError, setKeepError] = useState('');
  const [original, setOriginal] = useState(draft.original);
  const [empty, setEmpty] = useState(!draft.body);
  const [width, setWidth] = useState(store.page.width);
  const [margin, setMargin] = useState(false);
  const [recent, setRecent] = useState(false);
  const [items, setItems] = useState(store.page.recent);
  useEffect(() => {
    const oldest = items.at(-1);
    if (!oldest) return;
    const timer = setTimeout(
      () => {
        store.page.recent = items.filter((item) => Date.now() - item.activity < scratchLifetime);
        setItems(store.page.recent);
      },
      Math.max(0, Math.min(scratchLifetime, oldest.activity + scratchLifetime - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [store, items]);
  const marginHost = useRef<HTMLDivElement>(null);
  const marginView = useRef<EditorView | null>(null);
  const [raw, setRaw] = useState(false);
  const [message, setMessage] = useState('');
  const feedback = useRef<number>(0);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [mode] = useState(() => new Compartment());
  const resize = (w: number) => {
    store.page.width = Math.max(300, Math.min(window.innerWidth - 12, w));
    setWidth(store.page.width);
    store.change();
  };
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: draft.body,
        selection: { anchor: draft.anchor, head: draft.head },
        extensions: [
          exactText(draft.body),
          mode.of(stablePreview),
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          placeholder('Paste or type here…'),
          EditorView.contentAttributes.of({ 'aria-label': 'Scratch text' }),
          scratchClipboard(store),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged && !u.selectionSet) return;
            if (u.docChanged) {
              draft.body = source(u.state);
              setEmpty(!draft.body);
              if (draft.original.kind === 'pristine' && draft.body)
                draft.original = u.transactions[0]?.isUserEvent('input.paste')
                  ? { kind: 'captured', text: draft.body }
                  : { kind: 'typed' };
              setOriginal(draft.original);
            }
            const { anchor, head } = u.state.selection.main;
            Object.assign(draft, { anchor, head });
            store.change(u.docChanged);
          }),
        ],
      }),
    });
    view.current = editor;
    editor.focus();
    editor.scrollDOM.scrollTop = draft.scroll;
    editor.scrollDOM.onscroll = () => {
      draft.scroll = editor.scrollDOM.scrollTop;
      store.change();
    };
    return () => {
      clearTimeout(feedback.current);
      editor.destroy();
      view.current = null;
    };
  }, [draft, store, mode]);
  // The margin editor outlives its toggle, so hiding it keeps its undo history.
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: marginHost.current!,
      state: EditorState.create({
        doc: draft.margin,
        selection: { anchor: draft.marginStart, head: draft.marginEnd },
        extensions: [
          history(),
          exactText(draft.margin),
          keymap.of([...historyKeymap, ...defaultKeymap]),
          EditorView.lineWrapping,
          placeholder('Set text aside…'),
          EditorView.contentAttributes.of({ 'aria-label': 'Scratch margin' }),
          scratchClipboard(store, true),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged && !u.selectionSet) return;
            if (u.docChanged) draft.margin = source(u.state);
            draft.marginStart = u.state.selection.main.anchor;
            draft.marginEnd = u.state.selection.main.head;
            store.change(u.docChanged);
          }),
        ],
      }),
    });
    marginView.current = editor;
    editor.scrollDOM.onscroll = () => {
      draft.marginScroll = editor.scrollDOM.scrollTop;
      store.change();
    };
    return () => {
      editor.destroy();
      marginView.current = null;
    };
  }, [draft, store]);
  useLayoutEffect(() => {
    const editor = margin ? marginView.current : view.current;
    // A hidden editor cannot scroll, so the saved position applies once it shows.
    if (margin && editor) editor.scrollDOM.scrollTop = draft.marginScroll;
    editor?.focus();
  }, [margin, draft]);
  function toggle() {
    if (!host.current?.clientWidth) setMargin(false);
    const v = view.current!;
    v.dispatch({ effects: [v.scrollSnapshot(), mode.reconfigure(raw ? stablePreview : [])] });
    setRaw(!raw);
    v.focus();
  }
  function notify(text: string) {
    setMessage(text);
    clearTimeout(feedback.current);
    feedback.current = window.setTimeout(() => setMessage(''), behavior('codeCopyFeedbackMs'));
  }
  async function saveNote() {
    if (keeping || !draft.body) return;
    setKeeping(true);
    setKeepError('');
    try {
      const path = await keep(draft.body, (path, text) => api.invoke('fs:createFile', path, text, store.id));
      void refresh().catch(() => setKeepError('Saved. Could not refresh Quick Notes.'));
      notify('Kept in Quick Notes · ' + path);
    } catch (e) {
      setKeepError('Could not keep note. ' + (e instanceof Error ? e.message : 'Try again.'));
    } finally {
      setKeeping(false);
    }
  }
  function back(restore = false) {
    if (restore && original.kind === 'captured') {
      const v = view.current!;
      store.change(true);
      v.dispatch(insertExact(v.state, original.text, true));
    }
    setCompare(false);
    setMargin(false);
    requestAnimationFrame(() => view.current?.focus());
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (store.page.draft === draft) store.change(true);
      notify('Copied');
    } catch {
      notify('Copy failed');
    }
  }
  return (
    <aside className="scratch" inert={busy} aria-label="Scratch" style={{ width }}>
      <div
        className="scratch-resize"
        role="separator"
        tabIndex={0}
        aria-label="Resize Scratch"
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={300}
        aria-valuemax={window.innerWidth}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(window.innerWidth - e.clientX);
        }}
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            resize(width + (e.key === 'ArrowLeft' ? 24 : -24));
          }
        }}
      />
      <header>
        <div>
          <strong>Scratch</strong>
          <button onClick={() => load(null)}>New</button>
          <button aria-expanded={recent} onClick={() => setRecent(!recent)}>
            Recent
          </button>
          <button aria-label="Close Scratch" onClick={close}>
            ×
          </button>
        </div>
        <div>
          {compare && original.kind === 'captured' ? (
            <>
              <button onClick={() => back()}>Back to editing</button>
              <button onClick={() => copy(original.text)}>Copy original</button>
              <button onClick={() => back(true)}>Restore original</button>
            </>
          ) : (
            <>
              <button aria-pressed={margin} onClick={() => setMargin(!margin)}>
                Margin
              </button>
              <button aria-pressed={raw} onClick={toggle}>
                Source
              </button>
              {original.kind === 'captured' && <button onClick={() => setCompare(true)}>Compare</button>}
              <button className="scratch-copy" onClick={() => copy(draft.body)}>
                Copy Markdown
              </button>
              <button disabled={keeping || empty} onClick={saveNote}>
                Keep
              </button>
            </>
          )}
        </div>
      </header>
      {keepError && <div role="alert">{keepError}</div>}
      {error && <button onClick={() => void store.flush().catch(() => {})}>Save failed · Retry</button>}
      <span role="status">{message}</span>
      {recent && (
        <div
          className="scratch-recent"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setRecent(false);
          }}
        >
          {items.map((item) => (
            <button key={item.id} onClick={() => load(item.id)}>
              <span>{item.preview}</span>
              <time>{new Date(item.activity).toLocaleString()}</time>
            </button>
          ))}
          {!items.length && <span>No recent scratches</span>}
        </div>
      )}
      {compare && original.kind === 'captured' && (
        <div className="scratch-diff" tabIndex={0} aria-label="Changes from original">
          {original.text === draft.body
            ? 'No changes'
            : lineDiff(original.text.replaceAll('\r', '␍'), draft.body.replaceAll('\r', '␍')).map(({ kind, text }, i) => (
                <div key={i} className={kind}>
                  {kind === 'added' ? '+ ' : kind === 'removed' ? '− ' : '  '}
                  {text}
                </div>
              ))}
        </div>
      )}
      <div className="scratch-pages" hidden={compare}>
        <div className="md-view" ref={host} />
        <div className="md-view scratch-margin" hidden={!margin} ref={marginHost} />
      </div>
    </aside>
  );
}
