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
import { markdownAdapter } from './format';
import { holdMarkdownCommands } from './palette';
import { MarkdownSurface } from './surface';
import './markdown-view.css';

const CodeView = lazy(() => import('../code-view/CodeView').then((m) => ({ default: m.CodeView })));

/** Per tab: caret and scroll, restored when the tab is shown again. Dropped with the window. */
const places = new Map<string, { anchor: number; head: number; scrollTop: number }>();

// Tree clicks can replace the tab entirely. Keep recent edits by file, scoped
// to this workspace session, without retaining editor DOM or writing to disk.
type HistoryEntry = { text: string; history: unknown };
const histories = new WeakMap<ViewServices['buffers'], Map<WsPath, HistoryEntry>>();
const mounted = new WeakMap<ViewServices['buffers'], Map<WsPath, Set<MarkdownSurface>>>();
const recentLimit = 20;

export interface MarkdownViewProps {
  path: WsPath;
  services: ViewServices;
  viewKey?: string;
  autoFocus: boolean;
  onReady?(): void;
  /** A board's entered card: the card's own size and type. */
  card?: boolean;
}

/**
 * Block: markdown-view. The Markdown view (`view: 'markdown'`) of `.md` and
 * `.txt` on the file's buffer, and a board's entered note card (Phase 8
 * decisions 1, 5). The pane holds the buffer before this mounts. A read-only
 * buffer (over the text size limit) shows Code/Raw, as before.
 */
export function MarkdownView({ path, services, viewKey, autoFocus, onReady, card = false }: MarkdownViewProps) {
  const engine = useContext(ThemeContext);
  const { buffers } = services;
  const host = useRef<HTMLDivElement>(null);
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
    const recent = histories.get(buffers) ?? new Map<WsPath, HistoryEntry>();
    const remember = !card && !!viewKey;
    const open = mounted.get(buffers) ?? new Map<WsPath, Set<MarkdownSurface>>();
    const peers = open.get(path) ?? new Set<MarkdownSurface>();
    const matchingPeer = (text: string) => remember ? [...peers].find(peer => peer.text() === text) : undefined;
    const previous = remember ? recent.get(path) : undefined;
    if (remember) {
      mounted.set(buffers, open);
      open.set(path, peers);
      histories.set(buffers, recent);
      recent.delete(path);
    }
    const surface = new MarkdownSurface({
      previousHistory: matchingPeer(buffer.text)?.historySnapshot() ?? (previous?.text === buffer.text ? previous.history : undefined),
      parent: host.current,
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
        undoListeners.forEach((fn) => fn());
        formatListeners.forEach((fn) => fn());
      },
    });
    if (remember) peers.add(surface);
    if (!/\.txt$/i.test(path)) {
      adapter = markdownAdapter(surface, formatListeners);
      if (showBar) setFormat(adapter);
      releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
    }
    performance.mark('markdown:mounted');
    if (autoFocus) surface.focus();
    const place = viewKey ? places.get(viewKey) : undefined;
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
    const unsubscribe = buffers.subscribe(path, (event) => {
      if (event.type === 'reloaded') surface.setText(event.newContent);
      // Another view of the same buffer edited it (a second pane, a board): this one follows, keeping its place.
      else if (event.type === 'changed' && event.buffer.text !== surface.text()) {
        const peer = matchingPeer(event.buffer.text);
        surface.setText(event.buffer.text);
        if (peer) surface.restorePeerHistory(peer.historySnapshot());
      }
    });
    onReady?.();
    return () => {
      if (viewKey) places.set(viewKey, surface.place());
      if (remember) {
        peers.delete(surface);
        if (!peers.size) open.delete(path);
      }
      if (remember && !peers.size && (surface.canUndo() || surface.canRedo())) {
        recent.delete(path);
        recent.set(path, { text: surface.text(), history: surface.historySnapshot() });
        if (recent.size > recentLimit) recent.delete(recent.keys().next().value!);
      }
      releaseUndoRedo();
      unsubscribe();
      releaseFormat?.();
      stopReveal();
      stopTask?.();
      stopLlm?.();
      releaseCommands();
      setFormat(null);
      surface.destroy();
    };
    // One editor per path and tab; the props it reads are stable for a tab.
  }, [path, readOnly]);

  if (readOnly) {
    return (
      <Suspense fallback={null}>
        <CodeView path={path} buffers={buffers} {...(viewKey ? { viewKey } : {})} autoFocus={autoFocus} {...(onReady ? { onReady } : {})} />
      </Suspense>
    );
  }
  return (
    <div className={`md-view${card ? ' md-view--card' : ''}`} data-testid="markdown-view">
      {showBar && format && <FormatToolbar adapter={format} />}
      <div ref={host} className="md-view__host" />
    </div>
  );
}
