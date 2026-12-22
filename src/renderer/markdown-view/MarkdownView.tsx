import { editorHistory } from '../buffer-store/editor-history';
import { ThemeContext } from '../theme-engine/context';
import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import { openExternal, type RichContext } from '../rich-editor/context';
import { onReveal } from '../view-renderers/reveal';
import { registerTaskSource } from '../view-renderers/task-source';
import { registerLlmSource } from '../view-renderers/llm-source';
import { formatHandlerForAdapter, setActiveFormatHandler } from '../view-renderers/active-format';
import { FormatToolbar, type FormatAdapter } from '../view-renderers/FormatToolbar';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import { insertFootnote } from './commands';
import { frontmatterEnd } from './syntax';
import { markdownAdapter } from './format';
import { joinNoteHistory } from './note-history';
import { holdMarkdownCommands } from './palette';
import { MarkdownSurface } from './surface';
import './markdown-view.css';

const CodeView = lazy(() => import('../code-view/CodeView').then((m) => ({ default: m.CodeView })));

export interface MarkdownViewProps {
  path: WsPath;
  services: ViewServices;
  viewKey?: string;
  autoFocus: boolean;
  onReady?(): void;
  /** A board's entered card: the card's own size and type. */
  card?: boolean;
  reading?: { line: number };
  onDone?(): void;
}

/**
 * Block: markdown-view. The Markdown view (`view: 'markdown'`) of `.md` and
 * `.txt` on the file's buffer, and a board's entered note card (Phase 8
 * decisions 1, 5). The pane holds the buffer before this mounts. A read-only
 * buffer (over the text size limit) shows Code/Raw, as before.
 */
export function MarkdownView({ path, services, viewKey, autoFocus, onReady, reading, onDone, card = false }: MarkdownViewProps) {
  const engine = useContext(ThemeContext);
  const { buffers } = services;
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<MarkdownSurface | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [inProperties, setInProperties] = useState(false);
  const readOnly = buffers.get(path)?.state === 'readOnly';
  const [format, setFormat] = useState<FormatAdapter | null>(null);
  /** `.txt` is plain text: no formatting bar. Board cards have no room for one. */
  const showBar = !card && !/\.txt$/i.test(path);

  useEffect(() => {
    const buffer = buffers.get(path);
    if (readOnly || !host.current || !buffer) return;
    const ctx: RichContext = {
      basePath: path,
      workspaceId: services.workspaceId,
      files: services.files,
      definitions: () => ({}),
      open: (p) => services.open(p),
      openExternal,
    };
    const undoListeners = new Set<() => void>();
    const formatListeners = new Set<() => void>();
    let adapter: FormatAdapter | null = null;
    let releaseFormat: (() => void) | null = null;
    const parent = host.current;
    const { peer: surface, leave } = joinNoteHistory(buffers, path, seed => new MarkdownSurface({
      ...seed,
      parent,
      text: buffer.text,
      eol: buffer.eol,
      kind: /\.txt$/i.test(path) ? 'txt' : 'md',
      engine,
      writing: showBar && /\.(md|mdx|markdown)$/i.test(path) ? engine : null,
      readOnly: false,
      autoFocus: false,
      ctx,
      onText: (text) => buffers.edit(path, text, 'user'),
      onFocus: () => {
        if (adapter) {
          releaseFormat?.();
          releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
        }
      },
      onUpdate: () => {
        if (reading && editor.current) {
          const { selection, doc } = editor.current.view.state;
          setInProperties(selection.main.to <= frontmatterEnd(doc));
        }
        undoListeners.forEach((fn) => fn());
        formatListeners.forEach((fn) => fn());
      },
    }));
    if (!/\.txt$/i.test(path)) {
      adapter = markdownAdapter(surface, formatListeners);
      if (showBar) setFormat(adapter);
      releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
    }
    performance.mark('markdown:mounted');
    if (autoFocus) surface.focus();
    editor.current = surface;
    const place = !reading && viewKey ? editorHistory(buffers).markdownPlaces.get(viewKey) : undefined;
    if (place) surface.restorePlace(place);
    const releaseCommands = holdMarkdownCommands(services);
    const releaseUndoRedo = registerUndoRedo(viewKey, {
      focus: () => surface.focus(),
      canUndo: () => surface.canUndo(),
      canRedo: () => surface.canRedo(),
      undo: () => surface.undo(),
      redo: () => surface.redo(),
      subscribe: (cb) => {
        undoListeners.add(cb);
        return () => undoListeners.delete(cb);
      },
    });
    const stopReveal = onReveal(path, (line) => surface.revealLine(line));
    const stopTask = viewKey && !card ? registerTaskSource(viewKey, () => {
      const { doc, selection } = surface.view.state;
      const { from, to, empty } = selection.main;
      const line = doc.lineAt(from);
      return { path, anchor: { kind: 'line', line: line.number }, excerpt: empty ? line.text : doc.sliceString(from, to) };
    }) : undefined;
    const stopLlm = viewKey && !card ? registerLlmSource(viewKey, () => {
      const { doc, selection } = surface.view.state;
      const { from, to, empty } = selection.main;
      const curLine = doc.lineAt(from).number;
      let sectionHeading: string | undefined;
      for (let n = curLine; n >= 1; n--) {
        const m = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(doc.line(n).text);
        if (m) {
          sectionHeading = m[1]!.trim();
          break;
        }
      }
      const startLine = Math.max(1, curLine - 12);
      const endLine = Math.min(doc.lines, curLine + 12);
      const snippet = doc.sliceString(doc.line(startLine).from, doc.line(endLine).to);
      return {
        path,
        from,
        to,
        selection: empty ? '' : doc.sliceString(from, to),
        ...(sectionHeading ? { sectionHeading } : {}),
        snippet,
      };
    }) : undefined;
    onReady?.();
    return () => {
      editor.current = null;
      if (!reading && viewKey) editorHistory(buffers).markdownPlaces.set(viewKey, surface.place());
      leave();
      releaseUndoRedo();
      releaseFormat?.();
      stopReveal();
      stopTask?.();
      stopLlm?.();
      releaseCommands();
      setFormat(null);
      surface.destroy();
    };
    // One editor per path and tab; the props it reads are stable for a tab.
  }, [buffers, path, readOnly, viewKey]);

  useEffect(() => {
    if (reading) {
      setNote(null);
      editor.current?.revealLine(reading.line);
    }
  }, [reading]);

  const cancelNote = () => {
    setNote(null);
    editor.current?.focus();
  };

  if (readOnly) {
    return (
      <Suspense fallback={null}>
        <CodeView path={path} buffers={buffers} {...(viewKey ? { viewKey } : {})} autoFocus={autoFocus} {...(onReady ? { onReady } : {})} />
      </Suspense>
    );
  }
  return (
    <div className={`md-view${card ? ' md-view--card' : ''}`} data-testid="markdown-view"
      onKeyDown={e => {
        if (!onDone || e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (note === null && e.target !== editor.current?.view.contentDOM) return;
        e.preventDefault();
        e.stopPropagation();
        if (note !== null) cancelNote();
        else onDone();
      }}>
      {onDone && <div className="reading-tools" data-testid="reading-tools">
        {note === null ? <>
          <button type="button" disabled={inProperties} onClick={() => setNote('')}>Footnote</button>
          <button type="button" onClick={onDone}>Done</button>
        </> : (
          <form onSubmit={e => {
            e.preventDefault();
            if (!note.trim() || inProperties) return;
            editor.current?.run(insertFootnote(note.trim()));
            cancelNote();
          }}>
            <input autoFocus aria-label="Footnote text" placeholder="Write a footnote" value={note} onChange={e => setNote(e.target.value)} />
            <button disabled={!note.trim() || inProperties}>Add</button>
            <button type="button" onClick={cancelNote}>Cancel</button>
          </form>
        )}
      </div>}
      {showBar && format && <FormatToolbar adapter={format} />}
      <div ref={host} className="md-view__host" />
    </div>
  );
}
