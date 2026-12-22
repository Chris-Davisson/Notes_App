import { EditorState } from '@codemirror/state';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import { openExternal } from '../rich-editor/context';
import { ThemeContext } from '../theme-engine/context';
import { formatHandlerForAdapter, setActiveFormatHandler } from '../view-renderers/active-format';
import { FormatToolbar, type FormatAdapter } from '../view-renderers/FormatToolbar';
import type { ActivePassage } from '../view-renderers/ReadingPane';
import { insertFootnote } from './commands';
import { markdownAdapter } from './format';
import { MarkdownSurface } from './surface';
import './markdown-view.css';

interface Props {
  passage: ActivePassage;
  path: WsPath;
  services: ViewServices;
  commit(text: string, coalesce?: boolean): void;
  done(): void;
}

/** Mount the editable content at the original block's position. The host
 * takes up space in the page, so text below follows typing and line wraps. */
function mountPassage(target: HTMLElement) {
  const host = document.createElement('div');
  host.className = 'md-view inline-passage';
  host.dataset.testid = 'inline-passage';
  const style = getComputedStyle(target);
  if (target.dataset.field !== 'empty') {
    for (const name of ['font', 'letter-spacing', 'word-spacing', 'color', 'line-height', 'border-bottom', 'padding-bottom']) {
      host.style.setProperty(name, style.getPropertyValue(name));
    }
  }
  if (target.tagName === 'TD') {
    target.append(host);
    target.classList.add('inline-cell');
  } else {
    host.style.margin = style.margin;
    target.before(host);
    target.classList.add('inline-hidden');
  }
  return host;
}

export function InlineEditor({ passage, path, services, commit, done }: Props) {
  const engine = useContext(ThemeContext);
  const { buffers, workspaceId, files } = services;
  const [format, setFormat] = useState<FormatAdapter | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const editor = useRef<MarkdownSurface | null>(null);
  const { before, value, after, encode, target, field } = passage;

  useLayoutEffect(() => {
    const file = buffers.get(path);
    if (!file || file.text !== passage.source || !target.isConnected) { done(); return; }
    const host = mountPassage(target);
    const listeners = new Set<() => void>();
    let current = file.text;
    let writing = false;
    const surface = new MarkdownSurface({
      parent: host, externalHistory: true, text: value, eol: file.eol, kind: field ? 'txt' : 'md', engine,
      ctx: { basePath: path, workspaceId, files, definitions: () => ({}), open: p => services.open(p), openExternal },
      readOnly: false, autoFocus: false,
      reportHistory: () => {}, // The pane budgets undo for whole-file edits across passages.
      onUpdate: () => listeners.forEach(fn => fn()),
      onText: text => {
        const buffer = buffers.get(path);
        if (!buffer || buffer.state === 'readOnly' || buffer.text !== current) { done(); return; }
        current = before + encode(text) + after;
        writing = true;
        try { commit(current, true); } finally { writing = false; }
      },
    });
    editor.current = surface;
    const adapter = markdownAdapter(surface, listeners);
    setFormat(adapter);
    const release = setActiveFormatHandler(formatHandlerForAdapter(adapter), host);
    const stop = buffers.subscribe(path, () => {
      const next = buffers.get(path)?.text;
      if (writing || next === current) return;
      // Never splice a stale range into a file changed elsewhere. An undo
      // confined to this passage can be reflected without losing the caret.
      if (next === undefined || field || next.length < before.length + after.length ||
          !next.startsWith(before) || !next.endsWith(after) || encode(value) !== value) {
        done();
        return;
      }
      current = next;
      surface.setText(next.slice(before.length, next.length - after.length), true);
    });
    surface.view.contentDOM.setAttribute('aria-label', field ? 'Edit property' : 'Edit passage');
    surface.focus();
    if (passage.point) {
      const { left, top } = host.getBoundingClientRect();
      const anchor = surface.view.posAtCoords({ x: left + passage.point.x, y: top + passage.point.y }, false);
      surface.view.dispatch({ selection: { anchor } });
    }
    const bounds = host.getBoundingClientRect();
    const pane = host.closest('.article, .reader-scroll')!.getBoundingClientRect();
    if (!passage.point && (bounds.top < pane.top || bounds.bottom > pane.bottom)) host.scrollIntoView({ block: 'nearest' });
    return () => {
      stop();
      release();
      editor.current = null;
      surface.destroy();
      host.remove();
      target.classList.remove('inline-hidden', 'inline-cell');
    };
  }, [passage, buffers, path]);

  const addFootnote = () => {
    const surface = editor.current;
    const file = buffers.get(path);
    if (!surface || !file || !note?.trim()) return;
    const text = surface.text();
    if (file.text !== before + encode(text) + after) return;
    const offset = before.length + encode(text).length - text.length + surface.view.state.sliceDoc(0, surface.view.state.selection.main.to).length;
    const anchor = file.text.slice(0, offset).replace(/\r\n/g, '\n').length;
    const state = EditorState.create({
      doc: file.text, selection: { anchor },
      extensions: file.eol === 'crlf' ? [EditorState.lineSeparator.of('\r\n')] : [],
    });
    insertFootnote(note.trim())({ state, dispatch: tr => commit(tr.state.sliceDoc()) });
    done();
  };
  const cancel = () => { setNote(null); editor.current?.focus(); };
  return (
    <div className="reading-tools" data-testid="reading-tools">
      {note === null ? <>
        {format && !field && <FormatToolbar adapter={format} inlineOnly={target.tagName !== 'P' || Boolean(target.closest('li, blockquote, .reader-footnote, .article__references'))} />}
        {!field && !target.closest('.reader-footnote, .article__references') &&
          <button type="button" title="Add a numbered footnote at the cursor" onClick={() => setNote('')}>Footnote</button>}
        <button type="button" onClick={done}>Done</button>
      </> : (
        <form onSubmit={e => { e.preventDefault(); addFootnote(); }}>
          <input autoFocus aria-label="Footnote text" placeholder="Write a footnote" value={note}
            onKeyDown={e => { if (e.key === 'Escape') cancel(); }} onChange={e => setNote(e.target.value)} />
          <button disabled={!note.trim()}>Add</button>
          <button type="button" onClick={cancel}>Cancel</button>
        </form>
      )}
    </div>
  );
}
