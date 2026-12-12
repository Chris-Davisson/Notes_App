import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { EXTERNAL_SCHEMES } from '../../contracts/app';
import type { CanvasDocument, CanvasDocumentSnapshot, CanvasFileNode, CanvasGroupNode, CanvasLinkNode, CanvasNode, CanvasRect, CanvasTextNode } from '../../contracts/canvas';
import { TREE_DRAG_TYPE, TREE_MULTI_DRAG_TYPE } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardViewProps } from '../../contracts/views';
import type { WebMount } from '../../contracts/web-sandbox';
import { snapRect, type SnapGuide } from '../../shared/canvas-layout';
import { behavior } from '../../shared/config';
import { fileKindOf } from '../../shared/file-kind';
import { resolveLinkTarget, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';
import { toWsPath, wsBasename, wsDirname } from '../../shared/workspace-path';
import { youtubeEmbedUrl } from '../../shared/youtube';
import { createCanvasDocument } from '../canvas-document';
import { api } from '../ipc';
import { setActiveFormatHandler } from '../view-renderers/active-format';
import { takeTitleFocus } from '../view-renderers/reveal';
import { registerUndoRedo } from '../view-renderers/undo-redo';
import { colorOf } from './CanvasNode';
import { FileCard } from './cards/FileCard';
import { InlineWebFrame } from './cards/InlineWebFrame';
import { LinkCard } from './cards/LinkCard';
import { BoardContext, createPreviewCache, type BoardServices, type Preview } from './context';
import { extractInlineWebPage } from './inline-web';
import { LocateDialog } from './LocateDialog';
import { renderMarkdown } from './markdown';
import {
  applyTextareaFormat,
  autoArrangePage,
  deleteLines,
  duplicateLines,
  indentLines,
  insertLineAbove,
  insertLineBelow,
  moveLines,
  selectCurrentLine,
  swapSectionHorizontal,
  swapSectionVertical,
  toggleMarkdownTask,
  type TextEditState,
} from './page-editing';
import { pdfCardFit } from './pdf-fit';
import '../rich-editor/rich-doc.css';
import './whiteboard-view.css';
import './notebook-page.css';

const LOADING: CanvasDocumentSnapshot = { status: 'loading', data: { nodes: [], edges: [] }, readOnly: false, canUndo: false, canRedo: false, version: 0 };
const noSubscribe = () => () => {};
const newId = () => crypto.randomUUID();

/** Extra offset applied when a `.canvas` board containing negative coordinates is viewed as a paper page. */
const NEGATIVE_PAD = 24;
/** Soft cursor offset so clicking blank paper places the caret where the user clicked. */
const CLICK_OFFSET_X = 12;
const CLICK_OFFSET_Y = 20;
/** Trailing blank paper margin below and right of the furthest node so there is always room to click. */
const PAPER_TRAIL_X = 480;
const PAPER_TRAIL_Y = 480;
/** Video aspect ratio (16:9) + header chrome height for embedded YouTube and local video players. */
const VIDEO_ASPECT = 9 / 16;
const EMBED_HEADER_PX = 30;
/** Threshold before syncing measured auto-height back to the node. */
const HEIGHT_SYNC_DELTA = 10;
/** Spacing when multiple files are dropped at once. */
const MULTI_DROP_GAP = 24;
/** Default size when a text node renders as a live self-contained inline HTML/CSS/JS page. */
const INLINE_WEB_WIDTH = 480;
const INLINE_WEB_HEIGHT = 340;

type EmbedPrompt =
  | { kind: 'video'; x: number; y: number }
  | { kind: 'file'; x: number; y: number }
  | null;

interface ContextMenuState {
  clientX: number;
  clientY: number;
  paperX: number;
  paperY: number;
  nodeId?: string;
}

type ResizeAxis = 'e' | 's' | 'se';

function isLiveEmbedFile(file: string): boolean {
  const kind = fileKindOf(file);
  return kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf' || kind === 'html';
}

function defaultEmbedSize(file: string, baseWidth: number, baseHeight: number): { width: number; height: number } {
  const kind = fileKindOf(file);
  if (kind === 'video') {
    const width = Math.max(baseWidth, 480);
    return { width, height: Math.round(width * VIDEO_ASPECT) + EMBED_HEADER_PX };
  }
  if (kind === 'pdf') {
    const width = Math.max(baseWidth, 440);
    return { width, height: 560 };
  }
  if (kind === 'html') {
    const width = Math.max(baseWidth, 480);
    return { width, height: 340 };
  }
  if (kind === 'image') {
    const width = Math.max(baseWidth, 380);
    return { width, height: 280 };
  }
  if (kind === 'audio') {
    return { width: Math.max(baseWidth, 340), height: 112 };
  }
  return { width: Math.max(baseWidth, 360), height: Math.max(baseHeight, 240) };
}

function defaultLinkSize(url: string, baseWidth: number, baseHeight: number): { width: number; height: number } {
  if (youtubeEmbedUrl(url)) {
    const width = Math.max(baseWidth * 1.4, 520);
    return { width: Math.round(width), height: Math.round(width * VIDEO_ASPECT) + EMBED_HEADER_PX };
  }
  return { width: Math.max(baseWidth, 320), height: Math.max(baseHeight, 120) };
}

function pageTitleFromPath(path: WsPath): string {
  return wsBasename(path).replace(/\.(?:page|canvas)$/i, '') || wsBasename(path);
}

function pageExtFromPath(path: WsPath): string {
  const m = /\.(?:page|canvas)$/i.exec(wsBasename(path));
  return m ? m[0] : '.page';
}

function formatPageDate(mtimeMs: number | undefined): string {
  if (!mtimeMs) return '';
  try {
    return new Date(mtimeMs).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

/**
 * Block: whiteboard-view (renderer). OneNote-style Notebook Page (`view: 'page'`)
 * over the same JSON Canvas 1.0 document (`canvas-document`).
 *
 * Paper-space physics: native scrolling at 100% scale, single-click anywhere to
 * create borderless auto-height text columns with hover drag bars and width
 * handles, and live in-place media/video/PDF/HTML embeds.
 */
export const NotebookPageView = memo(function NotebookPageView({
  path,
  buffers,
  workspaceId,
  files,
  viewKey,
  autoFocus,
  onOpen,
  onRename,
  renderCardEditor,
  renderTextEditor,
  renderPage,
  colorizeCode,
  onReady,
}: WhiteboardViewProps) {
  const [doc, setDoc] = useState<CanvasDocument | null>(null);
  useEffect(() => {
    const d = createCanvasDocument({ path, buffers });
    setDoc(d);
    const releaseUndoRedo = registerUndoRedo(viewKey, {
      canUndo: () => d.snapshot().canUndo,
      canRedo: () => d.snapshot().canRedo,
      undo: () => {
        if (!d.snapshot().canUndo) return false;
        d.undo();
        return true;
      },
      redo: () => {
        if (!d.snapshot().canRedo) return false;
        d.redo();
        return true;
      },
      subscribe: d.subscribe,
    });
    return () => {
      releaseUndoRedo();
      d.dispose();
    };
  }, [path, buffers, viewKey]);

  const snap = useSyncExternalStore(doc?.subscribe ?? noSubscribe, () => doc?.snapshot() ?? LOADING);
  const readPreview = useCallback(async (file: WsPath): Promise<Preview> => {
    try {
      const r = await api.invoke('fs:readPreview', file, behavior('cardPreviewBytes'));
      return r.ok ? { ok: true, text: r.text, truncated: r.truncated } : { ok: false, reason: r.reason };
    } catch {
      return { ok: false, reason: 'io' };
    }
  }, []);
  const pdfPages = useCallback(async (file: WsPath) => {
    try {
      const r = await api.invoke('fs:pdfPages', file);
      return r.ok ? r.pages : null;
    } catch {
      return null;
    }
  }, []);
  const mountInlineWeb = useCallback((html: string) => api.invoke('web:mountInline', html), []);
  const unmountInlineWeb = useCallback((token: string) => api.invoke('web:unmount', token), []);

  useEffect(() => {
    if (snap.status !== 'loading') onReady();
  }, [snap.status, onReady]);

  if (!doc || snap.status === 'loading') return <div className="nb-page nb-page--message" data-testid="notebook-page-loading" />;
  if (snap.status !== 'ready') {
    return (
      <div className="nb-page nb-page--message" data-testid="notebook-page-invalid">
        <p>{snap.status === 'invalid' ? 'This file is not a valid JSON Canvas page.' : 'This page could not be opened.'}</p>
        {snap.error && <p className="whiteboard__detail">{snap.error}</p>}
        <p>Fix it as Code from the pane header, or restore an earlier version in History.</p>
      </div>
    );
  }

  return (
    <NotebookPaper
      key={path}
      doc={doc}
      nodes={snap.data.nodes}
      readOnly={snap.readOnly}
      path={path}
      workspaceId={workspaceId}
      files={files}
      autoFocus={autoFocus}
      onOpen={onOpen}
      onRename={onRename}
      renderCardEditor={renderCardEditor}
      renderTextEditor={renderTextEditor}
      renderPage={renderPage}
      colorizeCode={colorizeCode}
      readPreview={readPreview}
      pdfPages={pdfPages}
      mountInlineWeb={mountInlineWeb}
      unmountInlineWeb={unmountInlineWeb}
    />
  );
});

interface NotebookPaperProps {
  doc: CanvasDocument;
  nodes: readonly CanvasNode[];
  readOnly: boolean;
  path: WsPath;
  workspaceId: string;
  files: WhiteboardViewProps['files'];
  autoFocus: boolean;
  onOpen: WhiteboardViewProps['onOpen'];
  onRename?: WhiteboardViewProps['onRename'];
  renderCardEditor: WhiteboardViewProps['renderCardEditor'];
  renderTextEditor: WhiteboardViewProps['renderTextEditor'];
  renderPage: WhiteboardViewProps['renderPage'];
  colorizeCode: WhiteboardViewProps['colorizeCode'];
  readPreview(file: WsPath): Promise<Preview>;
  pdfPages(file: WsPath): Promise<{ width: number; height: number }[] | null>;
  mountInlineWeb(html: string): Promise<WebMount>;
  unmountInlineWeb(token: string): Promise<void>;
}

function NotebookPaper(props: NotebookPaperProps) {
  const {
    doc,
    nodes,
    readOnly,
    path,
    workspaceId,
    files,
    onOpen,
    onRename,
    readPreview,
    pdfPages,
    mountInlineWeb,
    unmountInlineWeb,
    renderCardEditor,
    renderTextEditor,
    renderPage,
    colorizeCode,
  } = props;
  const previews = useMemo(() => createPreviewCache(readPreview), [readPreview]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const itemEls = useRef(new Map<string, HTMLDivElement>());

  const [activeTextId, setActiveTextId] = useState<string | null>(null);
  const [activeFloorHeight, setActiveFloorHeight] = useState<number>(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [locateId, setLocateId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<EmbedPrompt>(null);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(() => pageTitleFromPath(path));
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleCommitInFlightRef = useRef(false);
  const suppressSheetClickRef = useRef(false);

  /** Live geometry overrides during drag or resize (committed as a single command on pointer up). */
  const [dragOverrides, setDragOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [resizeOverride, setResizeOverride] = useState<{ id: string; rect: CanvasRect } | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [interacting, setInteracting] = useState(false);

  /** Tracks a freshly clicked blank-paper column so it self-cleans if left empty on blur. */
  const ephemeralIdRef = useRef<string | null>(null);
  /** Suppresses empty cleanup only for the specific column whose drag bar or resize handle is actively held. */
  const draggingIdRef = useRef<string | null>(null);
  /** Latest node list ref for callbacks (blur, pointerup, fit). */
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  /** Latest text per node so blur cleanup sees edits that landed in the same tick. */
  const textCacheRef = useRef(new Map<string, string>());
  for (const n of nodes) {
    if (n.type === 'text') textCacheRef.current.set(n.id, n.text);
  }

  const pageStat = useSyncExternalStore(files.subscribe, () => files.stat(path));
  const sectionLabel = wsDirname(path);
  const dateLabel = formatPageDate(pageStat?.mtimeMs);

  const cfg = useMemo(
    () => ({
      columnWidth: behavior('pageColumnWidthPx'),
      newCard: behavior('newCardSize'),
      minCard: behavior('minCardSize'),
      dragThreshold: behavior('dragThresholdPx'),
      snapPx: behavior('canvasSnapPx'),
    }),
    [],
  );

  const activeTextIdRef = useRef<string | null>(null);
  activeTextIdRef.current = activeTextId;
  const editingTitleRef = useRef(false);
  editingTitleRef.current = editingTitle;

  // Focus scroll container when opened with autoFocus (unless title renaming takes initial focus).
  useEffect(() => {
    if (props.autoFocus && !editingTitleRef.current) scrollerRef.current?.focus({ preventScroll: true });
  }, [props.autoFocus]);

  // When a page was just created, open with the cursor straight on the inline Page Title (placeholder selected).
  useEffect(() => {
    if (!readOnly && onRename && takeTitleFocus(path)) {
      setTitleDraft(pageTitleFromPath(path));
      setEditingTitle(true);
    }
  }, [path, readOnly, onRename]);

  // If the user switches pages/tabs while an untouched empty column is open, remove it cleanly on unmount.
  useEffect(() => {
    return () => {
      const id = activeTextIdRef.current ?? ephemeralIdRef.current;
      if (!id || readOnly) return;
      const node = nodesRef.current.find((n): n is CanvasTextNode => n.id === id && n.type === 'text');
      if (!node) return;
      const latest = textCacheRef.current.get(id) ?? node.text;
      if (latest.trim() === '') doc.apply({ type: 'delete', nodeIds: [id], edgeIds: [] });
    };
  }, [doc, readOnly]);

  useEffect(() => {
    if (!editingTitle) return;
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, [editingTitle]);

  const startTitleEdit = useCallback(() => {
    if (readOnly || !onRename) return;
    setTitleDraft(pageTitleFromPath(path));
    setEditingTitle(true);
  }, [readOnly, onRename, path]);

  const commitTitleEdit = useCallback(async () => {
    if (titleCommitInFlightRef.current) return;
    titleCommitInFlightRef.current = true;
    const raw = titleDraft.trim();
    const stem = raw.replace(/\.+$/, '');
    const currentStem = pageTitleFromPath(path);
    setEditingTitle(false);
    try {
      if (!raw || stem === currentStem || !onRename) return;
      const ext = pageExtFromPath(path);
      const nextName = stem && stem.toLowerCase().endsWith(ext.toLowerCase()) ? stem : stem ? `${stem}${ext}` : raw;
      await onRename(nextName);
    } finally {
      titleCommitInFlightRef.current = false;
    }
  }, [titleDraft, path, onRename]);

  // Dismiss the custom page right-click menu when clicking outside the page, switching windows, or pressing Escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  // Compute paper coordinate offset (handles `.canvas` boards with negative coordinates gracefully).
  const origin = useMemo(() => {
    let minX = 0;
    let minY = 0;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
    }
    return {
      x: minX < 0 ? Math.round(-minX + NEGATIVE_PAD) : 0,
      y: minY < 0 ? Math.round(-minY + NEGATIVE_PAD) : 0,
    };
  }, [nodes]);

  const paperSize = useMemo(() => {
    let maxX = 0;
    let maxY = 0;
    for (const n of nodes) {
      const ov = dragOverrides[n.id];
      const rz = resizeOverride?.id === n.id ? resizeOverride.rect : null;
      const x = (rz?.x ?? ov?.x ?? n.x) + origin.x;
      const y = (rz?.y ?? ov?.y ?? n.y) + origin.y;
      const w = rz?.width ?? n.width;
      const h = rz?.height ?? n.height;
      if (x + w > maxX) maxX = x + w;
      if (y + h > maxY) maxY = y + h;
    }
    return { width: Math.ceil(maxX + PAPER_TRAIL_X), height: Math.ceil(maxY + PAPER_TRAIL_Y) };
  }, [nodes, origin, dragOverrides, resizeOverride]);

  /** Converts viewport client coordinates into document (JSON Canvas) coordinates. */
  const toPaper = useCallback(
    (clientX: number, clientY: number) => {
      const rect = sheetRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: Math.max(0, Math.round(clientX - rect.left - origin.x)),
        y: Math.max(0, Math.round(clientY - rect.top - origin.y)),
      };
    },
    [origin],
  );

  /** Default insertion spot inside the currently visible paper region (for header quick-add or paste). */
  const visibleInsertPoint = useCallback(() => {
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!scroller || !sheet) return { x: 0, y: 0 };
    const top = Math.max(0, scroller.scrollTop - sheet.offsetTop + 24);
    const left = Math.max(0, scroller.scrollLeft + 24);
    return { x: Math.max(0, Math.round(left - origin.x)), y: Math.max(0, Math.round(top - origin.y)) };
  }, [origin]);

  /** Syncs a text column's measured auto-height back to its JSON node quietly so Board view stays accurate. */
  const syncTextHeight = useCallback(
    (id: string) => {
      if (readOnly) return;
      const node = nodesRef.current.find((n): n is CanvasTextNode => n.id === id && n.type === 'text');
      const el = itemEls.current.get(id);
      if (!node || !el) return;
      const latest = textCacheRef.current.get(id) ?? node.text;
      if (extractInlineWebPage(latest)) {
        const nextW = Math.max(node.width, INLINE_WEB_WIDTH);
        const nextH = node.height <= cfg.minCard.height + HEIGHT_SYNC_DELTA ? INLINE_WEB_HEIGHT : Math.max(cfg.minCard.height, node.height);
        if (nextW !== node.width || nextH !== node.height) {
          doc.apply({ type: 'resize', id, rect: { x: node.x, y: node.y, width: nextW, height: nextH } }, { merge: `text:${id}` });
        }
        return;
      }
      const measured = Math.max(cfg.minCard.height, Math.round(el.offsetHeight));
      if (Math.abs(measured - node.height) >= HEIGHT_SYNC_DELTA) {
        doc.apply({ type: 'resize', id, rect: { x: node.x, y: node.y, width: node.width, height: measured } }, { merge: `text:${id}` });
      }
    },
    [doc, readOnly, cfg.minCard.height],
  );

  /** Removes a text column if it is completely empty (prevents invisible borderless ghost boxes). */
  const cleanupIfEmpty = useCallback(
    (id: string) => {
      if (readOnly || draggingIdRef.current === id) return;
      const node = nodesRef.current.find((n): n is CanvasTextNode => n.id === id && n.type === 'text');
      if (!node) return;
      const latest = textCacheRef.current.get(id) ?? node.text;
      if (latest.trim() === '') {
        if (ephemeralIdRef.current === id) ephemeralIdRef.current = null;
        doc.apply({ type: 'delete', nodeIds: [id], edgeIds: [] });
      } else {
        if (ephemeralIdRef.current === id) ephemeralIdRef.current = null;
        syncTextHeight(id);
      }
    },
    [doc, readOnly, syncTextHeight],
  );

  const editText = useCallback(
    (id: string, text: string) => {
      textCacheRef.current.set(id, text);
      if (text.trim() !== '' && ephemeralIdRef.current === id) ephemeralIdRef.current = null;
      doc.apply({ type: 'editText', id, text }, { merge: `text:${id}` });
    },
    [doc],
  );

  const blurText = useCallback(
    (id: string) => {
      if (draggingIdRef.current === id) return;
      setActiveTextId((cur) => (cur === id ? null : cur));
      cleanupIfEmpty(id);
    },
    [cleanupIfEmpty],
  );

  const spawnTextColumn = useCallback(
    (paperX: number, paperY: number) => {
      if (readOnly) return;
      const id = newId();
      const x = Math.max(0, Math.round(paperX - CLICK_OFFSET_X));
      const y = Math.max(0, Math.round(paperY - CLICK_OFFSET_Y));
      const node: CanvasTextNode = {
        id,
        type: 'text',
        x,
        y,
        width: cfg.columnWidth,
        height: cfg.minCard.height,
        text: '',
      };
      textCacheRef.current.set(id, '');
      ephemeralIdRef.current = id;
      if (doc.apply({ type: 'add', nodes: [node] })) {
        setSelectedId(id);
        setActiveFloorHeight(cfg.minCard.height);
        setActiveTextId(id);
      }
    },
    [doc, readOnly, cfg.columnWidth, cfg.minCard.height],
  );

  const enterTextColumn = useCallback(
    (id: string, e: ReactMouseEvent) => {
      const target = e.target as Element;

      // Toggle rendered checklist items directly on the page without entering raw Markdown mode.
      // Avoid calling preventDefault() when editable: canceling checkbox click reverts DOM `.checked` after React reconciles.
      const checkbox = target.closest('input.rich-task__box') as HTMLInputElement | null;
      if (checkbox) {
        e.stopPropagation();
        if (readOnly) {
          e.preventDefault();
          return;
        }
        const boxes = Array.from(e.currentTarget.querySelectorAll('input.rich-task__box'));
        const idx = boxes.indexOf(checkbox);
        const node = nodesRef.current.find((n): n is CanvasTextNode => n.id === id && n.type === 'text');
        if (idx >= 0 && node) {
          const next = toggleMarkdownTask(node.text, idx);
          if (next !== node.text) editText(id, next);
        }
        return;
      }

      // Open wikilinks and links on Cmd/Ctrl+Click without entering edit mode.
      if (e.metaKey || e.ctrlKey) {
        const wikiEl = target.closest('.rich-wikilink[data-wiki]') as HTMLElement | null;
        if (wikiEl) {
          e.preventDefault();
          e.stopPropagation();
          const rawTarget = (wikiEl.dataset.wiki ?? '').split('#')[0]!.split('|')[0]!.trim();
          if (rawTarget) {
            const key = wikiLookupKey(rawTarget);
            let matches = files.files().filter((p) => wikiKeys(p).includes(key));
            if (matches.length > 1 && rawTarget.includes('/')) {
              const tail = rawTarget.toLowerCase().replace(/^\/+/, '');
              const narrowed = matches.filter((p) => p.toLowerCase().endsWith(tail) || p.toLowerCase().endsWith(`${tail}.md`));
              if (narrowed.length) matches = narrowed;
            }
            if (matches.length === 1) onOpen(matches[0]!);
          }
          return;
        }
        const linkEl = target.closest('.rich-link[data-href]') as HTMLElement | null;
        if (linkEl) {
          e.preventDefault();
          e.stopPropagation();
          const href = linkEl.dataset.href ?? '';
          if (href && !href.startsWith('#')) {
            if (/^[a-z][a-z\d+.-]*:/i.test(href)) {
              const scheme = href.slice(0, href.indexOf(':') + 1).toLowerCase();
              if (EXTERNAL_SCHEMES.includes(scheme)) window.open(href, '_blank');
            } else {
              const resolved = resolveLinkTarget(path, href);
              if (resolved && files.stat(resolved)) onOpen(resolved);
            }
          }
          return;
        }
        if (target.closest('a, .rich-link, .rich-wikilink')) return;
      }

      if (readOnly) return;
      const measured = itemEls.current.get(id)?.offsetHeight ?? cfg.minCard.height;
      setSelectedId(id);
      setActiveFloorHeight(Math.max(cfg.minCard.height, measured));
      setActiveTextId(id);
    },
    [readOnly, cfg.minCard.height, editText, files, path, onOpen],
  );

  const deleteNode = useCallback(
    (id: string) => {
      if (readOnly) return;
      if (activeTextId === id) setActiveTextId(null);
      if (selectedId === id) setSelectedId(null);
      if (ephemeralIdRef.current === id) ephemeralIdRef.current = null;
      doc.apply({ type: 'delete', nodeIds: [id], edgeIds: [] });
      scrollerRef.current?.focus({ preventScroll: true });
    },
    [doc, readOnly, activeTextId, selectedId],
  );

  /** Measured rendered heights of all visible items (used by auto-arrange and vertical section swaps). */
  const measuredHeights = useCallback(() => {
    const map = new Map<string, number>();
    for (const n of nodesRef.current) {
      const el = itemEls.current.get(n.id);
      map.set(n.id, el ? Math.max(cfg.minCard.height, Math.round(el.offsetHeight)) : n.height);
    }
    return map;
  }, [cfg.minCard.height]);

  const arrangeSections = useCallback(() => {
    if (readOnly) return;
    const positions = autoArrangePage(nodesRef.current, measuredHeights());
    if (Object.keys(positions).length > 0) doc.apply({ type: 'move', positions });
  }, [doc, readOnly, measuredHeights]);

  const moveSectionVertical = useCallback(
    (id: string, direction: 'up' | 'down') => {
      if (readOnly) return false;
      const positions = swapSectionVertical(nodesRef.current, measuredHeights(), id, direction);
      if (!positions) return false;
      return doc.apply({ type: 'move', positions });
    },
    [doc, readOnly, measuredHeights],
  );

  const moveSectionHorizontal = useCallback(
    (id: string, direction: 'left' | 'right') => {
      if (readOnly) return false;
      const positions = swapSectionHorizontal(nodesRef.current, id, direction);
      if (!positions) return false;
      return doc.apply({ type: 'move', positions });
    },
    [doc, readOnly],
  );

  const addFileAt = useCallback(
    (file: WsPath, x: number, y: number) => {
      if (readOnly) return;
      const { width, height } = defaultEmbedSize(file, cfg.newCard.width, cfg.newCard.height);
      const id = newId();
      const node: CanvasFileNode = { id, type: 'file', file, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), width, height };
      if (doc.apply({ type: 'add', nodes: [node] })) setSelectedId(id);
    },
    [doc, readOnly, cfg.newCard.width, cfg.newCard.height],
  );

  const addLinkAt = useCallback(
    (rawUrl: string, x: number, y: number) => {
      if (readOnly) return;
      const url = rawUrl.trim();
      if (!url) return;
      const { width, height } = defaultLinkSize(url, cfg.newCard.width, cfg.newCard.height);
      const id = newId();
      const node: CanvasLinkNode = { id, type: 'link', url, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), width, height };
      if (doc.apply({ type: 'add', nodes: [node] })) setSelectedId(id);
    },
    [doc, readOnly, cfg.newCard.width, cfg.newCard.height],
  );

  const fitPdf = useCallback(
    (nodeId: string) => {
      if (readOnly) return;
      const node = nodesRef.current.find((n): n is CanvasFileNode => n.id === nodeId && n.type === 'file');
      if (!node) return;
      let target: WsPath;
      try {
        target = toWsPath(node.file);
      } catch {
        return;
      }
      void pdfPages(target).then((pages) => {
        if (!pages || pages.length === 0) return;
        const fit = pdfCardFit(node.width, pages, EMBED_HEADER_PX);
        doc.apply({ type: 'resize', id: node.id, rect: { x: node.x, y: node.y, width: fit.bodyWidth, height: fit.height } });
      });
    },
    [doc, readOnly, pdfPages],
  );

  /* ------------------------------------------------ drag & resize interactions */

  const startDrag = useCallback(
    (e: ReactPointerEvent, node: CanvasNode) => {
      if (readOnly || e.button !== 0) return;
      if ((e.target as Element).closest('[data-no-drag], button, input, a')) return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(null);
      if (activeTextIdRef.current && activeTextIdRef.current !== node.id) {
        const prev = activeTextIdRef.current;
        setActiveTextId(null);
        cleanupIfEmpty(prev);
      }
      setSelectedId(node.id);
      draggingIdRef.current = node.id;
      setInteracting(true);

      const startX = e.clientX;
      const startY = e.clientY;
      const baseX = node.x;
      const baseY = node.y;
      const others = nodesRef.current.filter((n) => n.id !== node.id);
      const elHeight = itemEls.current.get(node.id)?.offsetHeight ?? node.height;
      let moved = false;
      let latest = { x: baseX, y: baseY };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < cfg.dragThreshold) return;
        moved = true;
        const rawX = Math.max(-origin.x, Math.round(baseX + dx));
        const rawY = Math.max(-origin.y, Math.round(baseY + dy));
        if (ev.altKey) {
          latest = { x: rawX, y: rawY };
          setGuides([]);
        } else {
          const snapped = snapRect({ x: rawX, y: rawY, width: node.width, height: elHeight }, others, cfg.snapPx);
          latest = { x: Math.max(-origin.x, Math.round(snapped.x)), y: Math.max(-origin.y, Math.round(snapped.y)) };
          setGuides(snapped.guides);
        }
        setDragOverrides({ [node.id]: latest });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        draggingIdRef.current = null;
        setInteracting(false);
        setGuides([]);
        setDragOverrides({});
        if (moved && (latest.x !== baseX || latest.y !== baseY)) {
          doc.apply({ type: 'move', positions: { [node.id]: latest } });
        } else if (!moved) {
          // Clicking a section's drag handle selects the section cleanly so Del / Ctrl+Up/Down act on it immediately.
          if (activeTextIdRef.current) {
            const prev = activeTextIdRef.current;
            setActiveTextId(null);
            cleanupIfEmpty(prev);
          }
          setSelectedId(node.id);
          scrollerRef.current?.focus({ preventScroll: true });
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [doc, readOnly, cfg.dragThreshold, cfg.snapPx, origin.x, origin.y, cleanupIfEmpty],
  );

  const startResize = useCallback(
    (e: ReactPointerEvent, node: CanvasNode, axis: ResizeAxis) => {
      if (readOnly || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(null);
      if (activeTextIdRef.current && activeTextIdRef.current !== node.id) {
        const prev = activeTextIdRef.current;
        setActiveTextId(null);
        cleanupIfEmpty(prev);
      }
      setSelectedId(node.id);
      draggingIdRef.current = node.id;
      setInteracting(true);

      const isInlineWeb = node.type === 'text' && extractInlineWebPage(node.text) !== null;
      const startX = e.clientX;
      const startY = e.clientY;
      const baseW = node.width;
      const baseH =
        node.type === 'text' && !isInlineWeb
          ? Math.max(cfg.minCard.height, itemEls.current.get(node.id)?.offsetHeight ?? node.height)
          : Math.max(cfg.minCard.height, isInlineWeb && node.height <= cfg.minCard.height + HEIGHT_SYNC_DELTA ? INLINE_WEB_HEIGHT : node.height);
      let latest: CanvasRect = { x: node.x, y: node.y, width: baseW, height: baseH };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const width = axis === 'e' || axis === 'se' ? Math.max(cfg.minCard.width, Math.round(baseW + dx)) : baseW;
        const height = axis === 's' || axis === 'se' ? Math.max(cfg.minCard.height, Math.round(baseH + dy)) : baseH;
        latest = { x: node.x, y: node.y, width, height };
        setResizeOverride({ id: node.id, rect: latest });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        draggingIdRef.current = null;
        setInteracting(false);
        setResizeOverride(null);
        const finalHeight =
          node.type === 'text' && !isInlineWeb
            ? Math.max(cfg.minCard.height, Math.round(itemEls.current.get(node.id)?.offsetHeight ?? latest.height))
            : latest.height;
        if (latest.width !== node.width || finalHeight !== node.height) {
          doc.apply({ type: 'resize', id: node.id, rect: { x: node.x, y: node.y, width: latest.width, height: finalHeight } });
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [doc, readOnly, cfg.minCard.width, cfg.minCard.height, cleanupIfEmpty],
  );

  /* --------------------------------------------------- paper surface events */

  const onSheetClick = (e: ReactMouseEvent) => {
    if (menu) setMenu(null);
    if (suppressSheetClickRef.current) {
      suppressSheetClickRef.current = false;
      return;
    }
    if (editingTitle) return;
    if (readOnly || e.button !== 0) return;
    if ((e.target as Element).closest('.nb-item, .nb-group, .nb-menu, .wb-dialog')) return;
    const at = toPaper(e.clientX, e.clientY);
    spawnTextColumn(at.x, at.y);
  };

  const onSheetContextMenu = (e: ReactMouseEvent) => {
    if (readOnly) return;
    if ((e.target as Element).closest('.wb-dialog, input, textarea, [contenteditable="true"]')) return;
    // Let the native OS Copy menu handle selected text.
    if (window.getSelection()?.toString().trim()) return;
    e.preventDefault();
    const itemEl = (e.target as Element).closest('.nb-item') as HTMLElement | null;
    const nodeId = itemEl?.dataset.nodeId;
    const at = toPaper(e.clientX, e.clientY);
    const clientX = Math.min(e.clientX, Math.max(8, window.innerWidth - 220));
    const clientY = Math.min(e.clientY, Math.max(8, window.innerHeight - 200));
    if (nodeId) setSelectedId(nodeId);
    setMenu({ clientX, clientY, paperX: at.x, paperY: at.y, nodeId });
  };

  const onDragOver = (e: DragEvent) => {
    if (readOnly || (!e.dataTransfer.types.includes(TREE_DRAG_TYPE) && !e.dataTransfer.types.includes(TREE_MULTI_DRAG_TYPE))) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'link';
  };

  const onDrop = (e: DragEvent) => {
    if (readOnly) return;
    const rawMulti = e.dataTransfer.getData(TREE_MULTI_DRAG_TYPE);
    const single = e.dataTransfer.getData(TREE_DRAG_TYPE) as WsPath;
    const candidates = rawMulti ? (rawMulti.split('\n').filter(Boolean) as WsPath[]) : single ? [single] : [];
    const validFiles = candidates.filter((f) => files.stat(f)?.kind === 'file');
    if (validFiles.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const at = toPaper(e.clientX, e.clientY);
    if (validFiles.length === 1) {
      addFileAt(validFiles[0]!, at.x, at.y);
      return;
    }
    const added: CanvasNode[] = [];
    let cursorX = at.x;
    for (const file of validFiles) {
      const { width, height } = defaultEmbedSize(file, cfg.newCard.width, cfg.newCard.height);
      added.push({ id: newId(), type: 'file', file, x: Math.max(0, Math.round(cursorX)), y: Math.max(0, Math.round(at.y)), width, height });
      cursorX += width + MULTI_DROP_GAP;
    }
    if (doc.apply({ type: 'add', nodes: added }) && added[0]) setSelectedId(added[0].id);
  };

  const onPaste = (e: ClipboardEvent) => {
    if (readOnly) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable="true"]')) return;
    const text = e.clipboardData.getData('text/plain').trim();
    if (!text) return;
    if (/^https?:\/\/\S+$/i.test(text)) {
      e.preventDefault();
      const at = visibleInsertPoint();
      addLinkAt(text, at.x, at.y);
      return;
    }
    if (extractInlineWebPage(text)) {
      e.preventDefault();
      const at = visibleInsertPoint();
      const id = newId();
      const node: CanvasTextNode = {
        id,
        type: 'text',
        x: Math.max(0, Math.round(at.x)),
        y: Math.max(0, Math.round(at.y)),
        width: INLINE_WEB_WIDTH,
        height: INLINE_WEB_HEIGHT,
        text,
      };
      textCacheRef.current.set(id, text);
      if (doc.apply({ type: 'add', nodes: [node] })) setSelectedId(id);
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      if (menu) {
        setMenu(null);
        return;
      }
      if (prompt) {
        setPrompt(null);
        return;
      }
      if (activeTextId) {
        const id = activeTextId;
        setActiveTextId(null);
        cleanupIfEmpty(id);
        scrollerRef.current?.focus({ preventScroll: true });
        return;
      }
      setSelectedId(null);
      return;
    }

    const target = e.target as HTMLElement | null;
    // Never hijack navigation or arrange shortcuts while editing the Page Title or Embed dialogs.
    if (target?.closest('.nb-page__title-input, .wb-dialog')) return;

    const mod = e.metaKey || e.ctrlKey;
    const focusedSectionId = activeTextId ?? selectedId;

    // Auto-arrange all sections on the page (`Mod+Shift+L` or `Alt+Shift+F`).
    if ((mod && e.shiftKey && e.key.toLowerCase() === 'l') || (e.altKey && e.shiftKey && !mod && e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      arrangeSections();
      return;
    }

    // Move focused section up/down (`Ctrl+ArrowUp/Down`, also `Ctrl+Shift+ArrowUp/Down` for macOS).
    if (focusedSectionId && e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveSectionVertical(focusedSectionId, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }

    // Move focused section left/right (`Ctrl+Alt+ArrowLeft/Right` anywhere, or `Ctrl+ArrowLeft/Right` when not editing text).
    if (
      focusedSectionId &&
      e.ctrlKey &&
      !e.metaKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      (e.altKey || !activeTextId)
    ) {
      e.preventDefault();
      moveSectionHorizontal(focusedSectionId, e.key === 'ArrowLeft' ? 'left' : 'right');
      return;
    }

    if (target?.closest('input, textarea, [contenteditable="true"]')) return;

    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      doc.undo();
      return;
    }
    if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (e.ctrlKey && e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      doc.redo();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !activeTextId) {
      e.preventDefault();
      deleteNode(selectedId);
      return;
    }
    if (e.key === 'Enter' && selectedId && !activeTextId) {
      const node = nodesRef.current.find((n) => n.id === selectedId);
      if (node?.type === 'text') {
        e.preventDefault();
        const measured = itemEls.current.get(node.id)?.offsetHeight ?? cfg.minCard.height;
        setActiveFloorHeight(Math.max(cfg.minCard.height, measured));
        setActiveTextId(node.id);
      }
    }
  };

  const boardServices = useMemo<BoardServices>(
    () => ({
      workspaceId,
      files,
      previews,
      onOpen,
      onLocate: setLocateId,
      onFit: fitPdf,
      boardPath: path,
      renderCardEditor,
      renderTextEditor,
      renderPage,
      mountInlineWeb,
      unmountInlineWeb,
      colorizeCode,
    }),
    [workspaceId, files, previews, onOpen, fitPdf, path, renderCardEditor, renderTextEditor, renderPage, mountInlineWeb, unmountInlineWeb, colorizeCode],
  );

  const groups = useMemo(() => nodes.filter((n): n is CanvasGroupNode => n.type === 'group'), [nodes]);
  const items = useMemo(() => nodes.filter((n) => n.type !== 'group'), [nodes]);
  const locateNode = locateId ? nodes.find((n): n is CanvasFileNode => n.id === locateId && n.type === 'file') : undefined;

  const setItemEl = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) itemEls.current.set(id, el);
    else itemEls.current.delete(id);
  }, []);

  return (
    <BoardContext.Provider value={boardServices}>
      <div
        ref={scrollerRef}
        className={`nb-page${interacting ? ' is-interacting' : ''}`}
        tabIndex={0}
        data-testid="notebook-page"
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onClick={() => menu && setMenu(null)}
      >
        <header className="nb-page__header">
          <div className="nb-page__heading">
            {editingTitle ? (
              <input
                ref={titleInputRef}
                className="nb-page__title-input"
                data-testid="notebook-page-title-input"
                aria-label="Page title"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  void commitTitleEdit();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    void commitTitleEdit();
                    scrollerRef.current?.focus({ preventScroll: true });
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setEditingTitle(false);
                    setTitleDraft(pageTitleFromPath(path));
                    scrollerRef.current?.focus({ preventScroll: true });
                  }
                }}
              />
            ) : (
              <h1
                className={`nb-page__title${!readOnly && onRename ? ' is-editable' : ''}`}
                data-testid="notebook-page-title"
                title={!readOnly && onRename ? 'Click to rename page' : undefined}
                onClick={startTitleEdit}
              >
                {pageTitleFromPath(path)}
              </h1>
            )}
            <div className="nb-page__meta">
              {sectionLabel && <span className="nb-page__crumb">{sectionLabel}</span>}
              {sectionLabel && dateLabel && <span aria-hidden>·</span>}
              {dateLabel && <span>{dateLabel}</span>}
            </div>
          </div>
          {!readOnly && (
            <div className="nb-page__quick" data-testid="notebook-page-quick">
              {items.length > 1 && (
                <button
                  type="button"
                  className="nb-page__quick-btn"
                  data-testid="notebook-page-arrange"
                  title="Auto-arrange all sections cleanly (Ctrl/Cmd+Shift+L)"
                  onClick={arrangeSections}
                >
                  Arrange
                </button>
              )}
              <button
                type="button"
                className="nb-page__quick-btn"
                title="Embed a YouTube video or web link onto this page"
                onClick={() => {
                  const at = visibleInsertPoint();
                  setPrompt({ kind: 'video', x: at.x, y: at.y });
                }}
              >
                + Video / Link
              </button>
              <button
                type="button"
                className="nb-page__quick-btn"
                title="Embed an image, PDF, video, HTML page, or note from your workspace"
                onClick={() => {
                  const at = visibleInsertPoint();
                  setPrompt({ kind: 'file', x: at.x, y: at.y });
                }}
              >
                + File
              </button>
            </div>
          )}
        </header>

        <div
          ref={sheetRef}
          className="nb-page__sheet"
          data-testid="notebook-page-sheet"
          style={{ minWidth: paperSize.width, minHeight: paperSize.height }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            if ((e.target as Element).closest('.nb-item, .nb-group, .nb-menu, .wb-dialog')) return;
            // Clicking blank paper while editing dismisses/renders the current cell (and deletes it if empty) instead of spawning a new empty box.
            if (editingTitle || activeTextId !== null) suppressSheetClickRef.current = true;
          }}
          onClick={onSheetClick}
          onContextMenu={onSheetContextMenu}
        >
          {items.length === 0 && !readOnly && (
            <div className="nb-page__hint" aria-hidden>
              Click anywhere on the page to start typing — drag a column by its top handle to arrange notes side by side, or drop videos, images, and PDFs anywhere.
            </div>
          )}

          {groups.map((g) => {
            const color = colorOf(g.color);
            return (
              <div
                key={g.id}
                className={`nb-group${color ? ' has-color' : ''}`}
                style={{
                  left: g.x + origin.x,
                  top: g.y + origin.y,
                  width: g.width,
                  height: g.height,
                  ...(color ? ({ '--node-color': color } as CSSProperties) : {}),
                }}
              >
                {g.label && <span className="nb-group__label">{g.label}</span>}
              </div>
            );
          })}

          {items.map((node) => {
            const ov = dragOverrides[node.id];
            const rz = resizeOverride?.id === node.id ? resizeOverride.rect : null;
            const left = (rz?.x ?? ov?.x ?? node.x) + origin.x;
            const top = (rz?.y ?? ov?.y ?? node.y) + origin.y;
            const width = rz?.width ?? node.width;
            const height = rz?.height ?? node.height;
            const color = colorOf(node.color);

            if (node.type === 'text') {
              const isEditing = activeTextId === node.id;
              const isSelected = selectedId === node.id;
              const inlineWeb = !isEditing ? extractInlineWebPage(node.text) : null;

              if (inlineWeb) {
                const webHeight = rz?.height ?? (height <= cfg.minCard.height + HEIGHT_SYNC_DELTA ? INLINE_WEB_HEIGHT : height);
                return (
                  <div
                    key={node.id}
                    ref={(el) => setItemEl(node.id, el)}
                    className={`nb-item nb-item--embed${isSelected ? ' is-selected' : ''}${color ? ' has-color' : ''}`}
                    data-testid="page-column"
                    data-node-id={node.id}
                    style={{
                      left,
                      top,
                      width,
                      height: webHeight,
                      ...(color ? ({ '--node-color': color } as CSSProperties) : {}),
                    }}
                    onPointerDown={(e) => {
                      setSelectedId(node.id);
                      if (activeTextId && activeTextId !== node.id) {
                        const prev = activeTextId;
                        setActiveTextId(null);
                        cleanupIfEmpty(prev);
                      }
                      if ((e.target as Element).closest('.wb-file__header')) startDrag(e, node);
                    }}
                  >
                    {!readOnly && (
                      <div
                        className="nb-item__bar nb-item__bar--embed"
                        data-testid="page-column-handle"
                        title="Drag to move"
                        onMouseDown={(e) => e.preventDefault()}
                        onPointerDown={(e) => startDrag(e, node)}
                      >
                        <span className="nb-item__grip" aria-hidden />
                        <button
                          type="button"
                          className="nb-item__remove"
                          data-no-drag
                          title="Delete section"
                          aria-label="Delete section"
                          onClick={() => deleteNode(node.id)}
                        >
                          ×
                        </button>
                      </div>
                    )}
                    <div className="nb-embed__frame">
                      <div className="wb-file">
                        <div className="wb-file__header" title={inlineWeb.title}>
                          <span className="wb-file__name">{inlineWeb.title}</span>
                          {!readOnly && (
                            <button
                              type="button"
                              className="wb-file__action"
                              data-no-drag
                              data-testid="inline-web-edit"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(node.id);
                                setActiveFloorHeight(Math.max(cfg.minCard.height, webHeight));
                                setActiveTextId(node.id);
                              }}
                            >
                              Edit
                            </button>
                          )}
                        </div>
                        <InlineWebFrame html={inlineWeb.html} title={inlineWeb.title} />
                      </div>
                    </div>
                    {!readOnly && (
                      <>
                        <div className="nb-item__resize-e" data-testid="page-column-resize" onPointerDown={(e) => startResize(e, node, 'e')} />
                        <div className="nb-item__resize-s" onPointerDown={(e) => startResize(e, node, 's')} />
                        <div className="nb-item__resize-se" onPointerDown={(e) => startResize(e, node, 'se')} />
                      </>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={node.id}
                  ref={(el) => setItemEl(node.id, el)}
                  className={`nb-item nb-item--text${isEditing ? ' is-editing' : ''}${isSelected ? ' is-selected' : ''}${color ? ' has-color' : ''}`}
                  data-testid="page-column"
                  data-node-id={node.id}
                  style={{
                    left,
                    top,
                    width,
                    minHeight: cfg.minCard.height,
                    ...(color ? ({ '--node-color': color } as CSSProperties) : {}),
                  }}
                  onPointerDown={() => setSelectedId(node.id)}
                >
                  {!readOnly && (
                    <div
                      className="nb-item__bar"
                      data-testid="page-column-handle"
                      title="Drag to move column"
                      onMouseDown={(e) => e.preventDefault()}
                      onPointerDown={(e) => startDrag(e, node)}
                    >
                      <span className="nb-item__grip" aria-hidden />
                      <button
                        type="button"
                        className="nb-item__remove"
                        data-no-drag
                        title="Delete column"
                        aria-label="Delete column"
                        onClick={() => deleteNode(node.id)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                  <div
                    className="nb-item__body"
                    onMouseDown={(e) => {
                      if (!isEditing) return;
                      if ((e.target as Element).closest('textarea')) return;
                      const editor = e.currentTarget.querySelector('textarea');
                      if (editor) {
                        e.preventDefault();
                        editor.focus();
                      }
                    }}
                  >
                    {isEditing ? (
                      <PageColumnEditor
                        value={node.text}
                        width={width}
                        minHeight={Math.max(cfg.minCard.height, activeFloorHeight)}
                        baseMinHeight={cfg.minCard.height}
                        onChange={(t) => {
                          if (activeFloorHeight > cfg.minCard.height) setActiveFloorHeight(cfg.minCard.height);
                          editText(node.id, t);
                        }}
                        onBlur={() => blurText(node.id)}
                        onDeleteSection={() => deleteNode(node.id)}
                        onEscape={() => {
                          setActiveTextId(null);
                          cleanupIfEmpty(node.id);
                          scrollerRef.current?.focus({ preventScroll: true });
                        }}
                      />
                    ) : (
                      <div className="nb-text rich-doc" data-testid="page-column-text" onClick={(e) => enterTextColumn(node.id, e)}>
                        {node.text.trim() ? (
                          renderMarkdown(node.text, { boardPath: path, workspaceId, files, preserveLineBreaks: true })
                        ) : (
                          <span className="nb-text__placeholder">Click to type…</span>
                        )}
                      </div>
                    )}
                  </div>
                  {!readOnly && (
                    <div
                      className="nb-item__resize-e"
                      data-testid="page-column-resize"
                      title="Drag to resize column width"
                      onMouseDown={(e) => e.preventDefault()}
                      onPointerDown={(e) => startResize(e, node, 'e')}
                    />
                  )}
                </div>
              );
            }

            const isSelected = selectedId === node.id;
            const isPdf = node.type === 'file' && fileKindOf(node.file) === 'pdf';
            const liveEntered = node.type === 'link' || (node.type === 'file' && (isLiveEmbedFile(node.file) || isSelected));

            return (
              <div
                key={node.id}
                ref={(el) => setItemEl(node.id, el)}
                className={`nb-item nb-item--embed${isSelected ? ' is-selected' : ''}${color ? ' has-color' : ''}`}
                data-testid="page-embed"
                data-node-id={node.id}
                style={{
                  left,
                  top,
                  width,
                  height,
                  ...(color ? ({ '--node-color': color } as CSSProperties) : {}),
                }}
                onPointerDown={(e) => {
                  setSelectedId(node.id);
                  if (activeTextId) {
                    const prev = activeTextId;
                    setActiveTextId(null);
                    cleanupIfEmpty(prev);
                  }
                  if ((e.target as Element).closest('.wb-file__header')) startDrag(e, node);
                }}
              >
                {!readOnly && (
                  <div className="nb-item__bar nb-item__bar--embed" title="Drag to move" onPointerDown={(e) => startDrag(e, node)}>
                    <span className="nb-item__grip" aria-hidden />
                    <button
                      type="button"
                      className="nb-item__remove"
                      data-no-drag
                      title="Remove from page"
                      aria-label="Remove from page"
                      onClick={() => deleteNode(node.id)}
                    >
                      ×
                    </button>
                  </div>
                )}
                <div className="nb-embed__frame">
                  {node.type === 'file' ? <FileCard node={node} entered={liveEntered} /> : <LinkCard node={node} entered={liveEntered} />}
                </div>
                {!readOnly && (
                  <>
                    <div className="nb-item__resize-e" onPointerDown={(e) => startResize(e, node, 'e')} onDoubleClick={() => isPdf && fitPdf(node.id)} />
                    <div className="nb-item__resize-s" onPointerDown={(e) => startResize(e, node, 's')} onDoubleClick={() => isPdf && fitPdf(node.id)} />
                    <div className="nb-item__resize-se" onPointerDown={(e) => startResize(e, node, 'se')} onDoubleClick={() => isPdf && fitPdf(node.id)} />
                  </>
                )}
              </div>
            );
          })}

          {guides.map((g, i) =>
            g.axis === 'x' ? (
              <div
                key={`gx-${i}`}
                className="nb-guide nb-guide--x"
                style={{ left: g.at + origin.x, top: Math.min(g.from, g.to) + origin.y, height: Math.abs(g.to - g.from) }}
              />
            ) : (
              <div
                key={`gy-${i}`}
                className="nb-guide nb-guide--y"
                style={{ top: g.at + origin.y, left: Math.min(g.from, g.to) + origin.x, width: Math.abs(g.to - g.from) }}
              />
            ),
          )}
        </div>

        {menu && (
          <div
            className="nb-menu"
            role="menu"
            data-testid="page-context-menu"
            style={{ left: menu.clientX, top: menu.clientY }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {menu.nodeId ? (
              <>
                {nodes.find((n) => n.id === menu.nodeId)?.type === 'text' && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const id = menu.nodeId!;
                      setMenu(null);
                      const measured = itemEls.current.get(id)?.offsetHeight ?? cfg.minCard.height;
                      setActiveFloorHeight(Math.max(cfg.minCard.height, measured));
                      setActiveTextId(id);
                    }}
                  >
                    Edit text
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = menu.nodeId!;
                    setMenu(null);
                    moveSectionVertical(id, 'up');
                  }}
                >
                  Move section up (Ctrl+↑)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const id = menu.nodeId!;
                    setMenu(null);
                    moveSectionVertical(id, 'down');
                  }}
                >
                  Move section down (Ctrl+↓)
                </button>
                {items.length > 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      arrangeSections();
                    }}
                  >
                    Auto-arrange sections
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    const id = menu.nodeId!;
                    setMenu(null);
                    deleteNode(id);
                  }}
                >
                  Delete section (Del)
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const { paperX, paperY } = menu;
                    setMenu(null);
                    spawnTextColumn(paperX, paperY);
                  }}
                >
                  New text column here
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const { paperX, paperY } = menu;
                    setMenu(null);
                    setPrompt({ kind: 'video', x: paperX, y: paperY });
                  }}
                >
                  Embed video / link…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const { paperX, paperY } = menu;
                    setMenu(null);
                    setPrompt({ kind: 'file', x: paperX, y: paperY });
                  }}
                >
                  Embed workspace file…
                </button>
                {items.length > 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      arrangeSections();
                    }}
                  >
                    Auto-arrange sections
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {prompt?.kind === 'video' && (
          <EmbedLinkDialog
            onSubmit={(url) => {
              addLinkAt(url, prompt.x, prompt.y);
              setPrompt(null);
            }}
            onClose={() => setPrompt(null)}
          />
        )}

        {prompt?.kind === 'file' && (
          <EmbedFileDialog
            files={files}
            currentPath={path}
            onPick={(picked) => {
              addFileAt(picked, prompt.x, prompt.y);
              setPrompt(null);
            }}
            onClose={() => setPrompt(null)}
          />
        )}

        {locateNode && (
          <LocateDialog
            missing={locateNode.file}
            files={files}
            onPick={(picked) => {
              doc.apply({ type: 'replace', node: { ...locateNode, file: picked } });
              setLocateId(null);
            }}
            onClose={() => setLocateId(null)}
          />
        )}
      </div>
    </BoardContext.Provider>
  );
}

const MAX_COLUMN_UNDO = 200;

function PageColumnEditor({
  value,
  width,
  minHeight,
  baseMinHeight,
  onChange,
  onBlur,
  onDeleteSection,
  onEscape,
}: {
  value: string;
  width: number;
  minHeight: number;
  baseMinHeight: number;
  onChange(text: string): void;
  onBlur(): void;
  onDeleteSection(): void;
  onEscape(): void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const undoStackRef = useRef<TextEditState[]>([]);
  const redoStackRef = useRef<TextEditState[]>([]);
  const lastInputKindRef = useRef<'insert' | 'delete' | 'other' | null>(null);
  const prevSelectionRef = useRef<{ start: number; end: number }>({ start: value.length, end: value.length });

  const pushUndo = useCallback((snapshot: TextEditState) => {
    const stack = undoStackRef.current;
    const top = stack[stack.length - 1];
    if (top && top.value === snapshot.value && top.start === snapshot.start && top.end === snapshot.end) return;
    stack.push(snapshot);
    if (stack.length > MAX_COLUMN_UNDO) stack.shift();
    redoStackRef.current = [];
  }, []);

  const applyEdit = useCallback(
    (transform: (state: TextEditState) => TextEditState) => {
      const el = ref.current;
      if (!el) return;
      const before: TextEditState = { value: valueRef.current, start: el.selectionStart, end: el.selectionEnd };
      const next = transform(before);
      if (next.value === before.value) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(next.start, next.end);
        prevSelectionRef.current = { start: next.start, end: next.end };
        return;
      }
      pushUndo(before);
      lastInputKindRef.current = 'other';
      pendingSelectionRef.current = { start: next.start, end: next.end };
      prevSelectionRef.current = { start: next.start, end: next.end };
      onChangeRef.current(next.value);
    },
    [pushUndo],
  );

  // Register this column with the active-format registry so native right-click -> Format works in `.page` cells.
  useEffect(() => {
    return setActiveFormatHandler((action) => applyEdit((s) => applyTextareaFormat(s, action)), ref.current);
  }, [applyEdit]);

  // Focus immediately on mount and place the caret at the end of existing text.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
    prevSelectionRef.current = { start: end, end };
  }, []);

  // Restore caret synchronously on commit (before the next keystroke) and auto-size before paint.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (pendingSelectionRef.current) {
      const { start, end } = pendingSelectionRef.current;
      pendingSelectionRef.current = null;
      el.focus({ preventScroll: true });
      el.setSelectionRange(start, end);
      prevSelectionRef.current = { start, end };
    }
    el.style.height = 'auto';
    const next = Math.max(minHeight, baseMinHeight, el.scrollHeight);
    el.style.height = `${next}px`;
  }, [value, width, minHeight, baseMinHeight]);

  return (
    <textarea
      ref={ref}
      className="nb-text-editor"
      data-testid="page-column-editor"
      spellCheck
      placeholder="Type here…"
      value={value}
      onSelect={(e) => {
        prevSelectionRef.current = { start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd };
      }}
      onChange={(e) => {
        const prevText = valueRef.current;
        const nextText = e.target.value;
        const delta = nextText.length - prevText.length;
        const kind: 'insert' | 'delete' | 'other' = delta > 0 ? 'insert' : delta < 0 ? 'delete' : 'other';
        const insertedChar = delta === 1 ? nextText[e.target.selectionStart - 1] ?? '' : '';
        const shouldCheckpoint =
          undoStackRef.current.length === 0 ||
          lastInputKindRef.current !== kind ||
          Math.abs(delta) > 1 ||
          insertedChar === '\n' ||
          (insertedChar === ' ' && prevSelectionRef.current.start > 0 && !/\s/.test(prevText[prevSelectionRef.current.start - 1] ?? ''));
        if (shouldCheckpoint) {
          pushUndo({ value: prevText, start: prevSelectionRef.current.start, end: prevSelectionRef.current.end });
        }
        lastInputKindRef.current = kind;
        prevSelectionRef.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
        onChange(nextText);
      }}
      onBlur={onBlur}
      onKeyDown={(e) => {
        const mod = e.metaKey || e.ctrlKey;
        const key = e.key.toLowerCase();

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onEscape();
          return;
        }

        // Local Undo/Redo inside the controlled `<textarea>` so VS Code shortcuts & Format menu edits undo cleanly.
        if (mod && !e.altKey && !e.shiftKey && key === 'z') {
          e.preventDefault();
          e.stopPropagation();
          const prev = undoStackRef.current.pop();
          const el = ref.current;
          if (!prev || !el) return;
          redoStackRef.current.push({ value: valueRef.current, start: el.selectionStart, end: el.selectionEnd });
          lastInputKindRef.current = 'other';
          pendingSelectionRef.current = { start: prev.start, end: prev.end };
          prevSelectionRef.current = { start: prev.start, end: prev.end };
          onChangeRef.current(prev.value);
          return;
        }
        if ((mod && e.shiftKey && !e.altKey && key === 'z') || (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && key === 'y')) {
          e.preventDefault();
          e.stopPropagation();
          const next = redoStackRef.current.pop();
          const el = ref.current;
          if (!next || !el) return;
          undoStackRef.current.push({ value: valueRef.current, start: el.selectionStart, end: el.selectionEnd });
          lastInputKindRef.current = 'other';
          pendingSelectionRef.current = { start: next.start, end: next.end };
          prevSelectionRef.current = { start: next.start, end: next.end };
          onChangeRef.current(next.value);
          return;
        }

        // Delete empty section with Delete/Backspace, or delete focused section anytime with Ctrl/Cmd+Delete or Ctrl/Cmd+Shift+Backspace.
        if (
          ((e.key === 'Delete' || e.key === 'Backspace') && value === '' && !mod && !e.altKey) ||
          (mod && e.key === 'Delete') ||
          (mod && e.shiftKey && e.key === 'Backspace')
        ) {
          e.preventDefault();
          e.stopPropagation();
          onDeleteSection();
          return;
        }

        // VS Code: Ctrl/Cmd+Enter -> insert line below without splitting; Ctrl/Cmd+Shift+Enter -> insert line above.
        if (mod && !e.altKey && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit(e.shiftKey ? insertLineAbove : insertLineBelow);
          return;
        }

        // VS Code: Alt+Up/Down -> move line(s); Alt+Shift+Up/Down -> duplicate line(s).
        if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          e.stopPropagation();
          const dir = e.key === 'ArrowUp' ? 'up' : 'down';
          applyEdit((s) => (e.shiftKey ? duplicateLines(s, dir) : moveLines(s, dir)));
          return;
        }

        // VS Code: Ctrl/Cmd+Shift+K -> delete current line(s).
        if (mod && e.shiftKey && !e.altKey && key === 'k') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit(deleteLines);
          return;
        }

        // VS Code: Ctrl/Cmd+L -> select current line (or extend to next line).
        if (mod && !e.shiftKey && !e.altKey && key === 'l') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit(selectCurrentLine);
          return;
        }

        // Markdown formatting shortcuts (same as Rich/Markdown views).
        if (mod && !e.altKey && !e.shiftKey && key === 'b') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit((s) => applyTextareaFormat(s, 'bold'));
          return;
        }
        if (mod && !e.altKey && !e.shiftKey && key === 'i') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit((s) => applyTextareaFormat(s, 'italic'));
          return;
        }
        if (mod && e.shiftKey && !e.altKey && key === 'x') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit((s) => applyTextareaFormat(s, 'strike'));
          return;
        }
        if (mod && !e.shiftKey && !e.altKey && e.key === '`') {
          e.preventDefault();
          e.stopPropagation();
          applyEdit((s) => applyTextareaFormat(s, 'code'));
          return;
        }

        // VS Code: Tab / Shift+Tab -> indent or outdent lines.
        if (e.key === 'Tab' && !mod && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          applyEdit((s) => indentLines(s, e.shiftKey));
        }
      }}
    />
  );
}

function EmbedLinkDialog({ onSubmit, onClose }: { onSubmit(url: string): void; onClose(): void }) {
  const [url, setUrl] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  return (
    <form
      className="wb-dialog"
      role="dialog"
      aria-label="Embed video or link"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) onSubmit(url.trim());
      }}
    >
      <div className="wb-dialog__title">Embed YouTube Video or Web Link</div>
      <input
        ref={inputRef}
        className="wb-dialog__input"
        placeholder="https://www.youtube.com/watch?v=…"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <div className="wb-dialog__actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" disabled={!url.trim()}>
          Embed
        </button>
      </div>
    </form>
  );
}

const MAX_PICK_SHOWN = 60;

function EmbedFileDialog({
  files,
  currentPath,
  onPick,
  onClose,
}: {
  files: WhiteboardViewProps['files'];
  currentPath: WsPath;
  onPick(path: WsPath): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const all = useMemo(() => files.files().filter((p) => p !== currentPath), [files, currentPath]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? all.filter((p) => p.toLowerCase().includes(q)) : all;
    return list.slice(0, MAX_PICK_SHOWN);
  }, [all, query]);

  return (
    <div
      className="wb-dialog"
      role="dialog"
      aria-label="Embed workspace file"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
    >
      <div className="wb-dialog__title">Embed Workspace File</div>
      <input
        ref={inputRef}
        className="wb-dialog__input"
        placeholder="Filter images, PDFs, videos, HTML, notes…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="wb-dialog__list">
        {shown.map((p) => (
          <li key={p}>
            <button type="button" onClick={() => onPick(p)}>
              {p}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="wb-dialog__empty">No matching files in workspace</li>}
      </ul>
      <div className="wb-dialog__actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
