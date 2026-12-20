import { type ActiveHistory, editorHistory, historySlot } from '../buffer-store/editor-history';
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

// Tree clicks can replace the tab entirely. Keep recent edits by file, scoped
// to this workspace session, without retaining editor DOM or writing to disk.
const histories = historySlot<unknown>('markdown');
interface OpenNote { peers: Set<MarkdownSurface>; budget: ActiveHistory }
const mounted = new WeakMap<ViewServices['buffers'], Map<WsPath, OpenNote>>();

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
    const open = mounted.get(buffers) ?? new Map<WsPath, OpenNote>();
    mounted.set(buffers, open);
    const existing = open.get(path);
    const peers = existing?.peers ?? new Set<MarkdownSurface>();
    const budget = existing?.budget ?? editorHistory(buffers).track(path, limit => {
      const first = peers.values().next().value;
      if (!first) return 0;
      const bytes = first.trimHistory(limit);
      for (const peer of peers) if (peer !== first) peer.restorePeerHistory(first.historySnapshot(), bytes);
      return bytes;
    });
    open.set(path, { peers, budget });
    const matchingPeer = (text: string) => [...peers].find(peer => peer.text() === text);
    const openPeer = matchingPeer(buffer.text);
    const surface = new MarkdownSurface({
      previousHistory: openPeer?.historySnapshot() ?? histories.take(buffers, path, buffer.text),
      previousHistoryBytes: openPeer?.historyEstimate(),
      reportHistory: budget.update,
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
    peers.add(surface);
    if (!/\.txt$/i.test(path)) {
      adapter = markdownAdapter(surface, formatListeners);
      if (showBar) setFormat(adapter);
      releaseFormat = setActiveFormatHandler(formatHandlerForAdapter(adapter), host.current);
    }
    performance.mark('markdown:mounted');
    if (autoFocus) surface.focus();
    const place = viewKey ? editorHistory(buffers).markdownPlaces.get(viewKey) : undefined;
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
      if (event.type === 'reloaded') surface.setText(event.newContent, true);
      // Another view of the same buffer edited it (a second pane, a board): this one follows, keeping its place.
      else if (event.type === 'changed' && event.buffer.text !== surface.text()) {
        const peer = matchingPeer(event.buffer.text);
        surface.setText(event.buffer.text, !peer);
        if (peer) surface.restorePeerHistory(peer.historySnapshot(), peer.historyEstimate());
      }
    });
    onReady?.();
    return () => {
      if (viewKey) editorHistory(buffers).markdownPlaces.set(viewKey, surface.place());
      peers.delete(surface);
      if (!peers.size) open.delete(path);
      if (!peers.size && budget.release() && (surface.canUndo() || surface.canRedo())) {
        histories.save(buffers, path, surface.text(), surface.historySnapshot(), surface.historyBytes());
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
  }, [buffers, path, readOnly, viewKey]);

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
