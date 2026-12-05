import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { CanvasData, CanvasDocument, CanvasFileNode, CanvasGroupNode, CanvasNode as Node, CanvasRect, CanvasSide, CanvasTextNode } from '../../contracts/canvas';
import { TREE_DRAG_TYPE } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { WhiteboardFiles } from '../../contracts/views';
import { behavior } from '../../shared/config';
import { fileKindOf } from '../../shared/file-kind';
import { youtubeEmbedUrl } from '../../shared/youtube';
import { toWsPath, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { lengthToken } from '../tokens';
import { CanvasNode, Chrome, nodeStyle, type CardHandlers } from './CanvasNode';
import { GroupCard } from './cards/GroupCard';
import { ConnectorLayer, type DraftEdge, type EdgeHandlers } from './ConnectorLayer';
import { BoardContext, createPreviewCache, type BoardServices, type Preview } from './context';
import { boundsOf, containsCenter, containsPoint, fitViewport, intersects, nearestSide, resized, visibleRect, zoomAt, type Point, type ResizeHandle, type Viewport } from './geometry';
import { LocateDialog } from './LocateDialog';
import { noteName } from './note-name';
import { pdfCardFit, type PageSize } from './pdf-fit';

/**
 * The board surface, ported from StrataCanvas `InfiniteCanvas.tsx` (VISION §2)
 * onto canvas-document. Pan and zoom live in local state, so a gesture
 * re-renders this component and nothing else; only cards near the viewport
 * are mounted (`cullingMarginPx`), and below `lowDetailZoom` they are plain
 * blocks, except live cards (pages, PDFs, video, YouTube), which keep their
 * content down to `liveCardZoom` (Phase 5 decision 27). A gesture changes nothing in the document until it ends: drags and
 * resizes draw from local overrides, then land as one command.
 */
export interface InfiniteCanvasProps {
  doc: CanvasDocument;
  data: CanvasData;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  path: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  initialViewport: Viewport | null;
  autoFocus: boolean;
  onOpen(path: WsPath): void;
  /** A context bundle of these cards (Phase 6 decision 8). */
  onBundle(nodeIds: string[]): void;
  createNote(path: WsPath, text: string): Promise<boolean>;
  renderCardEditor(path: WsPath): ReactNode;
  renderTextEditor(props: RichTextEditorProps): ReactNode;
  renderPage(path: WsPath): ReactNode;
  colorizeCode(path: WsPath, text: string): Promise<string[]>;
  readPreview(path: WsPath): Promise<Preview>;
  /** A PDF's page sizes in points, or null when they cannot be read. */
  pdfPages(path: WsPath): Promise<PageSize[] | null>;
  saveViewport(vp: Viewport): void;
  onReady(): void;
}

type Interaction =
  | { mode: 'none' }
  | { mode: 'pan'; lastX: number; lastY: number }
  | { mode: 'pending'; startX: number; startY: number }
  | { mode: 'drag'; startX: number; startY: number; origins: Map<string, CanvasRect> }
  /** `start` is the press in world space, so a board scrolled mid-resize keeps the handle under the pointer. */
  | { mode: 'resize'; start: Point; lastX: number; lastY: number; id: string; handle: ResizeHandle; initial: CanvasRect; current: CanvasRect | null }
  | { mode: 'marquee'; start: Point }
  | { mode: 'connect'; from: string; side: CanvasSide };

/** Controls inside a card that take the pointer themselves and never start a drag. */
const INTERACTIVE = 'button, input, textarea, select, a[href], audio, video[controls], [data-no-drag]';
/** Wheel tuning, from StrataCanvas: a pinch reports small deltas, a mouse wheel notch large ones. */
const PINCH_INTENSITY = 0.01;
const WHEEL_INTENSITY = 0.0015;
const WHEEL_STEP = 50;
const WHEEL_LINE = 16;
const ZOOM_STEP_LIMIT = 2;
const GESTURE_GAP_MS = 250;
/** Pointer slack when dropping a connection onto a card. */
const CONNECT_SLACK = 10;
const ZOOM_BUTTON_STEP = 1.25;
/** A new video card: twice a new card's width, 16:9 below its header. */
const VIDEO_CARD_SCALE = 2;
const VIDEO_ASPECT = 16 / 9;
const LIVE_KINDS = new Set(['html', 'pdf', 'video']);

/** Cards whose content stays live down to `liveCardZoom`: pages, PDFs, video files, YouTube links (Phase 5 decision 27). */
export function isLiveCard(n: Node): boolean {
  if (n.type === 'file') return LIVE_KINDS.has(fileKindOf(n.file));
  return n.type === 'link' && youtubeEmbedUrl(n.url) !== null;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
/** Culling works in zoom steps of this factor, so a zoom gesture re-culls a few times, not on every event. */
const CULL_ZOOM_STEP = 1.25;

/**
 * The world rect to mount cards in: the viewport grown by at least
 * `margin` screen pixels, snapped outward to a grid one margin wide at a
 * coarse zoom step. Same numbers while a gesture stays inside one cell.
 */
export function cullRect(vp: Viewport, size: { width: number; height: number } | null, margin: number): [number, number, number, number] | null {
  if (!size) return null;
  if (margin <= 0) {
    const r = visibleRect(vp, size, 0);
    return [r.x, r.y, r.width, r.height];
  }
  const step = margin / CULL_ZOOM_STEP ** Math.floor(Math.log(vp.zoom) / Math.log(CULL_ZOOM_STEP));
  const left = Math.floor((-vp.x / vp.zoom - step) / step) * step;
  const top = Math.floor((-vp.y / vp.zoom - step) / step) * step;
  const right = Math.ceil(((size.width - vp.x) / vp.zoom + step) / step) * step;
  const bottom = Math.ceil(((size.height - vp.y) / vp.zoom + step) / step) * step;
  return [left, top, right - left, bottom - top];
}

/** The fewest share of `detailCardBudget` a board counts as, so an empty board's margin stays finite. */
const MIN_SPARSENESS = 1 / 16;

/** Cards (groups not counted) as a share of `budget`, from MIN_SPARSENESS to 1: the detail zooms scale by it, the culling margin by its inverse. */
export function sparsenessOf(nodes: readonly Node[], budget: number): number {
  let cards = 0;
  for (const n of nodes) if (n.type !== 'group') cards++;
  return Math.min(Math.max(cards / budget, MIN_SPARSENESS), 1);
}

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function InfiniteCanvas(props: InfiniteCanvasProps) {
  const { doc, data, readOnly, files, workspaceId } = props;
  const container = useRef<HTMLDivElement>(null);
  const config = useMemo(
    () => ({
      margin: behavior('cullingMarginPx'),
      lowDetailZoom: behavior('lowDetailZoom'),
      liveCardZoom: behavior('liveCardZoom'),
      minZoom: behavior('canvasMinZoom'),
      maxZoom: behavior('canvasMaxZoom'),
      dragThreshold: behavior('dragThresholdPx'),
      newCard: behavior('newCardSize'),
      minCard: behavior('minCardSize'),
      upgradesPerFrame: behavior('cardUpgradesPerFrame'),
      detailCardBudget: behavior('detailCardBudget'),
      grid: lengthToken('size', 'canvas-grid'),
      groupPadding: lengthToken('size', 'group-padding'),
    }),
    [],
  );

  /* ---------------------------------------------------------------- viewport */
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [vp, setVp] = useState<Viewport>(props.initialViewport ?? { x: 0, y: 0, zoom: 1 });
  const vpRef = useRef(vp);
  const fitted = useRef(props.initialViewport !== null);

  const applyViewport = useCallback(
    (next: Viewport) => {
      const zoom = Math.min(Math.max(next.zoom, config.minZoom), config.maxZoom);
      const v = zoom === next.zoom ? next : { ...next, zoom };
      vpRef.current = v;
      setVp(v);
    },
    [config],
  );

  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const save = props.saveViewport;
  useEffect(() => () => save(vpRef.current), [save]);

  const fit = useCallback(() => {
    if (!size) return;
    const content = boundsOf(dataRef.current.nodes, config.groupPadding);
    applyViewport(content ? fitViewport(content, size, config.minZoom, 1) : { x: size.width / 2, y: size.height / 2, zoom: 1 });
  }, [size, config, applyViewport]);

  // A board with no saved viewport opens fitted to its content.
  useLayoutEffect(() => {
    if (!fitted.current && size) {
      fitted.current = true;
      fit();
    }
  }, [size, fit]);

  /* --------------------------------------------------------------- selection */
  const [selected, setSelected] = useState<ReadonlySet<string>>(EMPTY_SET);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [entered, setEntered] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, CanvasRect> | null>(null);
  const [draft, setDraft] = useState<DraftEdge | null>(null);
  const [marquee, setMarquee] = useState<CanvasRect | null>(null);
  const [locate, setLocate] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The Add video field's text, or null while it is closed. */
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const enteredRef = useRef(entered);
  enteredRef.current = entered;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const nodes = useMemo(() => (overrides ? data.nodes.map((n) => (overrides.has(n.id) ? { ...n, ...overrides.get(n.id)! } : n)) : data.nodes), [data.nodes, overrides]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // An undo, redo or reload can take a selected or entered node away.
  useEffect(() => {
    const ids = new Set(data.nodes.map((n) => n.id));
    if ([...selected].some((id) => !ids.has(id))) setSelected(new Set([...selected].filter((id) => ids.has(id))));
    if (entered && !ids.has(entered)) setEntered(null);
    if (selectedEdge && !data.edges.some((e) => e.id === selectedEdge)) setSelectedEdge(null);
  }, [data, selected, entered, selectedEdge]);

  const exit = useCallback(() => {
    if (enteredRef.current) doc.seal();
    setEntered(null);
    container.current?.focus({ preventScroll: true });
  }, [doc]);

  /* ---------------------------------------------------------------- culling */
  // The culled area is the viewport plus `cullingMarginPx`, widened to a coarse grid and a coarse zoom step,
  // so it (and everything computed from it) changes every few hundred pixels of a gesture instead of every event.
  // A sparse board (fewer cards than `detailCardBudget`) keeps detail further out and mounts cards further away.
  const sparseness = sparsenessOf(data.nodes, config.detailCardBudget);
  const [cx, cy, cw, ch] = cullRect(vp, size, config.margin / sparseness) ?? [];
  const view = useMemo<CanvasRect | null>(() => (cx === undefined ? null : { x: cx, y: cy!, width: cw!, height: ch! }), [cx, cy, cw, ch]);
  const lowDetail = vp.zoom < config.lowDetailZoom * sparseness;
  const liveDetail = vp.zoom >= config.liveCardZoom * sparseness;
  const visible = useMemo(() => {
    if (!view) return { groups: [] as CanvasGroupNode[], cards: [] as Node[] };
    const groups: CanvasGroupNode[] = [];
    const cards: Node[] = [];
    for (const n of nodes) {
      const keep = n.id === entered || selected.has(n.id) || overrides?.has(n.id) || intersects(view, n);
      if (!keep) continue;
      if (n.type === 'group') groups.push(n);
      else cards.push(n);
    }
    return { groups, cards };
  }, [nodes, view, entered, selected, overrides]);

  /*
   * Cards mount as placeholders and turn to full detail a few per frame (`cardUpgradesPerFrame`), so a zoom out never mounts hundreds at once.
   * Below `lowDetailZoom` only live cards stay or turn detailed; below `liveCardZoom` none do.
   */
  const upgraded = useRef(new Set<string>());
  const [upgradeTick, setUpgradeTick] = useState(0);
  useEffect(() => {
    const mounted = new Map(visible.cards.map((c) => [c.id, c]));
    for (const id of upgraded.current) {
      const card = mounted.get(id);
      if (!card || !liveDetail || (lowDetail && !isLiveCard(card))) upgraded.current.delete(id);
    }
    if (!liveDetail) return;
    const pending = visible.cards.filter((c) => !upgraded.current.has(c.id) && (!lowDetail || isLiveCard(c)));
    if (pending.length === 0) return;
    const frame = requestAnimationFrame(() => {
      const onScreen = size ? visibleRect(vpRef.current, size, 0) : null;
      pending.sort((a, b) => Number(onScreen ? !intersects(onScreen, a) : 0) - Number(onScreen ? !intersects(onScreen, b) : 0));
      for (const c of pending.slice(0, config.upgradesPerFrame)) upgraded.current.add(c.id);
      setUpgradeTick((t) => t + 1);
    });
    return () => cancelAnimationFrame(frame);
  });

  // First paint: the pane is ready (`coldStart` when a board is the restored file).
  const onReady = props.onReady;
  useEffect(() => {
    const frame = requestAnimationFrame(onReady);
    return () => cancelAnimationFrame(frame);
  }, [onReady]);

  useEffect(() => {
    if (props.autoFocus) container.current?.focus({ preventScroll: true });
  }, [props.autoFocus]);

  /* ------------------------------------------------------------ interactions */
  const interaction = useRef<Interaction>({ mode: 'none' });

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = container.current?.getBoundingClientRect();
    const v = vpRef.current;
    return { x: (clientX - (rect?.left ?? 0) - v.x) / v.zoom, y: (clientY - (rect?.top ?? 0) - v.y) / v.zoom };
  }, []);

  /** Nodes that move with a drag: the selection, plus everything inside a selected group. */
  const dragSet = useCallback((ids: ReadonlySet<string>): Map<string, CanvasRect> => {
    const all = dataRef.current.nodes;
    const out = new Map<string, CanvasRect>();
    const add = (n: Node) => {
      if (out.has(n.id)) return;
      out.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
      if (n.type === 'group') for (const m of all) if (m.id !== n.id && containsCenter(n, m)) add(m);
    };
    for (const n of all) if (ids.has(n.id)) add(n);
    return out;
  }, []);

  /** The resized card with its handle at the pointer's world position (the pointer may not have moved: the board may have scrolled under it). */
  const resizeToPointer = useCallback(
    (s: Extract<Interaction, { mode: 'resize' }>) => {
      const p = toWorld(s.lastX, s.lastY);
      s.current = resized(s.initial, s.handle, p.x - s.start.x, p.y - s.start.y, config.minCard);
      setOverrides(new Map([[s.id, s.current]]));
    },
    [config, toWorld],
  );

  const onMove = useCallback(
    (e: PointerEvent) => {
      const s = interaction.current;
      const zoom = vpRef.current.zoom;
      switch (s.mode) {
        case 'pan': {
          const v = vpRef.current;
          applyViewport({ x: v.x + e.clientX - s.lastX, y: v.y + e.clientY - s.lastY, zoom: v.zoom });
          s.lastX = e.clientX;
          s.lastY = e.clientY;
          return;
        }
        case 'pending':
          if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < config.dragThreshold) return;
          interaction.current = { mode: 'drag', startX: s.startX, startY: s.startY, origins: dragSet(selectedRef.current) };
          return;
        case 'drag': {
          // From the gesture's total travel, so rounding never drifts a card from the pointer.
          const dx = (e.clientX - s.startX) / zoom;
          const dy = (e.clientY - s.startY) / zoom;
          const next = new Map<string, CanvasRect>();
          for (const [id, o] of s.origins) next.set(id, { ...o, x: Math.round(o.x + dx), y: Math.round(o.y + dy) });
          setOverrides(next);
          return;
        }
        case 'resize': {
          s.lastX = e.clientX;
          s.lastY = e.clientY;
          resizeToPointer(s);
          return;
        }
        case 'marquee': {
          const p = toWorld(e.clientX, e.clientY);
          const box = { x: Math.min(s.start.x, p.x), y: Math.min(s.start.y, p.y), width: Math.abs(p.x - s.start.x), height: Math.abs(p.y - s.start.y) };
          setMarquee(box);
          setSelected(new Set(dataRef.current.nodes.filter((n) => n.type !== 'group' && intersects(box, n)).map((n) => n.id)));
          return;
        }
        case 'connect':
          setDraft({ from: s.from, side: s.side, to: toWorld(e.clientX, e.clientY) });
          return;
      }
    },
    [applyViewport, config, dragSet, resizeToPointer, toWorld],
  );

  const endRef = useRef<(e: PointerEvent) => void>(() => {});
  const onUp = useCallback(
    (e: PointerEvent) => {
      const s = interaction.current;
      interaction.current = { mode: 'none' };
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', endRef.current);
      window.removeEventListener('pointercancel', endRef.current);
      if (s.mode === 'drag') {
        const zoom = vpRef.current.zoom;
        const dx = (e.clientX - s.startX) / zoom;
        const dy = (e.clientY - s.startY) / zoom;
        const positions: Record<string, Point> = {};
        for (const [id, o] of s.origins) positions[id] = { x: o.x + dx, y: o.y + dy };
        doc.apply({ type: 'move', positions });
        setOverrides(null);
      } else if (s.mode === 'resize') {
        if (s.current) doc.apply({ type: 'resize', id: s.id, rect: s.current });
        setOverrides(null);
      } else if (s.mode === 'marquee') {
        setMarquee(null);
      } else if (s.mode === 'connect') {
        setDraft(null);
        const p = toWorld(e.clientX, e.clientY);
        const all = dataRef.current.nodes;
        // Topmost card first, then groups.
        const target =
          [...all].reverse().find((n) => n.type !== 'group' && n.id !== s.from && containsPoint(n, p, CONNECT_SLACK)) ??
          [...all].reverse().find((n) => n.type === 'group' && n.id !== s.from && containsPoint(n, p, CONNECT_SLACK));
        if (target) doc.apply({ type: 'connect', edge: { id: newId(), fromNode: s.from, fromSide: s.side, toNode: target.id, toSide: nearestSide(target, p) } });
      }
    },
    [doc, onMove, toWorld],
  );
  endRef.current = onUp;

  const begin = useCallback(
    (next: Interaction) => {
      interaction.current = next;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', endRef.current);
      window.addEventListener('pointercancel', endRef.current);
    },
    [onMove],
  );

  useEffect(
    () => () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', endRef.current);
      window.removeEventListener('pointercancel', endRef.current);
    },
    [onMove],
  );

  const select = useCallback((ids: ReadonlySet<string>) => {
    setSelected(ids);
    setSelectedEdge(null);
  }, []);

  const fitToContentRef = useRef<(id: string) => Promise<void>>(async () => {});
  const cardHandlers = useMemo<CardHandlers>(
    () => ({
      onPress(e, id) {
        if (e.button !== 0) return;
        e.stopPropagation();
        const target = e.target as Element;
        // Inside the entered card, the body belongs to its editor.
        if (enteredRef.current === id && target.closest('[data-card-body]')) return;
        if (enteredRef.current && enteredRef.current !== id) exit();
        const current = selectedRef.current;
        if (e.shiftKey) {
          const next = new Set(current);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          select(next);
          return;
        }
        if (!current.has(id)) select(new Set([id]));
        else setSelectedEdge(null);
        if (readOnlyRef.current || target.closest(INTERACTIVE)) return;
        begin({ mode: 'pending', startX: e.clientX, startY: e.clientY });
      },
      onResizeStart(e, id, handle) {
        if (e.button !== 0 || readOnlyRef.current) return;
        e.stopPropagation();
        const n = dataRef.current.nodes.find((m) => m.id === id);
        if (n) begin({ mode: 'resize', start: toWorld(e.clientX, e.clientY), lastX: e.clientX, lastY: e.clientY, id, handle, initial: { x: n.x, y: n.y, width: n.width, height: n.height }, current: null });
      },
      onConnectStart(e, id, side) {
        if (e.button !== 0 || readOnlyRef.current) return;
        e.stopPropagation();
        begin({ mode: 'connect', from: id, side });
        setDraft({ from: id, side, to: toWorld(e.clientX, e.clientY) });
      },
      onEnter(id) {
        if (enteredRef.current === id) return;
        doc.seal();
        select(new Set([id]));
        setEntered(id);
      },
      onEditText(id, text) {
        doc.apply({ type: 'editText', id, text }, { merge: `text:${id}` });
      },
      onFit(id) {
        void fitToContentRef.current(id);
      },
    }),
    [begin, doc, exit, select, toWorld],
  );

  const edgeHandlers = useMemo<EdgeHandlers>(
    () => ({
      onEdgePress(e, id) {
        if (e.button !== 0) return;
        e.stopPropagation();
        if (enteredRef.current) exit();
        setSelected(EMPTY_SET);
        setSelectedEdge(id);
      },
      onEdgeEdit(id) {
        if (readOnlyRef.current) return;
        doc.seal();
        setSelectedEdge(id);
        setEditingEdge(id);
      },
      onLabel(id, label) {
        doc.apply({ type: 'label', id, label }, { merge: `label:${id}` });
      },
      onLabelDone() {
        doc.seal();
        setEditingEdge(null);
        container.current?.focus({ preventScroll: true });
      },
    }),
    [doc, exit],
  );

  const onBackgroundDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    container.current?.focus({ preventScroll: true });
    if (enteredRef.current) exit();
    if (e.button === 0 && e.shiftKey) {
      const start = toWorld(e.clientX, e.clientY);
      setMarquee({ ...start, width: 0, height: 0 });
      begin({ mode: 'marquee', start });
      return;
    }
    if (e.button === 1) e.preventDefault();
    select(EMPTY_SET);
    begin({ mode: 'pan', lastX: e.clientX, lastY: e.clientY });
  };

  /* -------------------------------------------------------------- wheel zoom */
  const gesture = useRef({ last: 0, trackpad: false });
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // The wheel while a resize handle is held scrolls the board (never zooms it) and the resize follows the pointer,
      // so a card can be stretched past the edge of the view.
      const s = interaction.current;
      if (s.mode === 'resize') {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? el.clientHeight : 1;
        const v = vpRef.current;
        applyViewport({ x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit, zoom: v.zoom });
        resizeToPointer(s);
        return;
      }
      const zoomKey = e.ctrlKey || e.metaKey;
      // The entered card scrolls itself; Ctrl/Cmd+wheel still zooms the board.
      if (!zoomKey && (e.target as Element | null)?.closest?.('.is-entered [data-card-body]')) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? rect.height : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      // A wheel sends large whole vertical steps; a trackpad small or diagonal ones. A gesture that looked like a trackpad stays one.
      const g = gesture.current;
      const now = performance.now();
      if (now - g.last > GESTURE_GAP_MS) g.trackpad = false;
      g.last = now;
      const wheel = e.deltaMode !== 0 || (dx === 0 && Math.abs(dy) >= WHEEL_STEP && Number.isInteger(e.deltaY));
      if (!wheel) g.trackpad = true;
      const v = vpRef.current;
      if (zoomKey || (wheel && !g.trackpad)) {
        const intensity = e.ctrlKey && Math.abs(dy) < WHEEL_STEP ? PINCH_INTENSITY : WHEEL_INTENSITY;
        const factor = Math.min(Math.max(Math.exp(-dy * intensity), 1 / ZOOM_STEP_LIMIT), ZOOM_STEP_LIMIT);
        const zoom = Math.min(Math.max(v.zoom * factor, config.minZoom), config.maxZoom);
        applyViewport(zoomAt(v, { x: e.clientX - rect.left, y: e.clientY - rect.top }, zoom));
      } else {
        applyViewport({ x: v.x - dx, y: v.y - dy, zoom: v.zoom });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyViewport, config, resizeToPointer]);

  const zoomBy = (factor: number) => {
    if (!size) return;
    const v = vpRef.current;
    applyViewport(zoomAt(v, { x: size.width / 2, y: size.height / 2 }, Math.min(Math.max(v.zoom * factor, config.minZoom), config.maxZoom)));
  };

  /* ------------------------------------------------------------------ edits */
  const addCardAt = useCallback(
    (center: Point, node: Partial<Node> & Pick<Node, 'type'>) => {
      const { width, height } = config.newCard;
      const id = newId();
      const added = doc.apply({ type: 'add', nodes: [{ id, x: center.x - width / 2, y: center.y - height / 2, width, height, ...node } as Node] });
      return added ? id : null;
    },
    [doc, config],
  );

  const addTextCard = (center: Point) => {
    const id = addCardAt(center, { type: 'text', text: '' });
    if (id) {
      select(new Set([id]));
      setEntered(id);
    }
  };

  /** Add video (Phase 5 decision 34): a YouTube link node, 16:9 below its header, at the view's centre. */
  const addVideo = (raw: string) => {
    if (!youtubeEmbedUrl(raw)) {
      setNotice('Not a YouTube video link');
      return;
    }
    setVideoUrl(null);
    const width = config.newCard.width * VIDEO_CARD_SCALE;
    const height = Math.round(width / VIDEO_ASPECT + lengthToken('size', 'card-header'));
    const center = viewCenter();
    const id = newId();
    if (doc.apply({ type: 'add', nodes: [{ id, type: 'link', url: raw.trim(), x: center.x - width / 2, y: center.y - height / 2, width, height }] })) select(new Set([id]));
    container.current?.focus({ preventScroll: true });
  };

  const viewCenter = (): Point => (size ? toWorld((container.current?.getBoundingClientRect().left ?? 0) + size.width / 2, (container.current?.getBoundingClientRect().top ?? 0) + size.height / 2) : { x: 0, y: 0 });

  const deleteSelection = () => {
    const nodeIds = [...selectedRef.current];
    if (nodeIds.length === 0 && !selectedEdge) return;
    doc.apply({ type: 'delete', nodeIds, edgeIds: selectedEdge ? [selectedEdge] : [] });
    select(EMPTY_SET);
  };

  const groupSelection = () => {
    const picked = dataRef.current.nodes.filter((n) => selectedRef.current.has(n.id));
    const box = boundsOf(picked, config.groupPadding);
    if (!box) return;
    const id = newId();
    if (doc.apply({ type: 'group', group: { id, type: 'group', label: 'Group', ...box } })) select(new Set([id]));
  };

  const selectedText = useMemo(() => {
    if (selected.size !== 1) return null;
    const n = nodeMap.get([...selected][0]!);
    return n?.type === 'text' ? n : null;
  }, [selected, nodeMap]);

  /** Extract to Note File (Phase 2 decision 4): the note beside the board, the card swapped for a file card in one command. */
  const extract = async (node: CanvasTextNode) => {
    const wanted = wsJoin(wsDirname(props.path), `${noteName(node.text)}.md`);
    const taken = (p: WsPath) => files.stat(p) !== undefined;
    const path = taken(wanted) ? wsDuplicateName(wanted, taken) : wanted;
    if (!(await props.createNote(path, node.text))) {
      setNotice(`Could not create ${path}`);
      return;
    }
    const { text: _text, ...rest } = node;
    doc.apply({ type: 'replace', node: { ...rest, type: 'file', file: path } as CanvasFileNode });
  };

  /** Fit to PDF: a PDF card grows or shrinks to show every page, narrowing only when the viewer would leave space beside them. */
  const pdfPages = props.pdfPages;
  const fitToContent = useCallback(
    async (id: string) => {
      const n = dataRef.current.nodes.find((m) => m.id === id);
      if (readOnlyRef.current || n?.type !== 'file' || fileKindOf(n.file) !== 'pdf') return;
      let path: WsPath;
      try {
        path = toWsPath(n.file);
      } catch {
        return;
      }
      const pages = await pdfPages(path);
      if (!pages || pages.length === 0) {
        setNotice('Could not read the pages of this PDF');
        return;
      }
      const now = dataRef.current.nodes.find((m) => m.id === id);
      if (!now) return;
      // The body's size as drawn, so the header and borders count whatever the tokens say.
      const body = container.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"] .wb-file__body`);
      const border = lengthToken('size', 'hairline');
      const bodyWidth = body?.clientWidth || now.width - border * 2;
      const chrome = body ? now.height - body.clientHeight : lengthToken('size', 'card-header') + border * 2;
      const fitted = pdfCardFit(bodyWidth, pages, chrome);
      const width = Math.max(config.minCard.width, now.width - bodyWidth + fitted.bodyWidth);
      const height = Math.max(config.minCard.height, fitted.height);
      if (width !== now.width || height !== now.height) doc.apply({ type: 'resize', id, rect: { x: now.x, y: now.y, width, height } });
    },
    [doc, config, pdfPages],
  );

  fitToContentRef.current = fitToContent;

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const inField = (e.target as Element).closest('input, textarea');
    if (e.key === 'Escape') {
      e.preventDefault();
      if (enteredRef.current) exit();
      else select(EMPTY_SET);
      return;
    }
    if (inField) return;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) doc.redo();
      else doc.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      doc.redo();
    } else if (mod && key === 'a') {
      e.preventDefault();
      select(new Set(dataRef.current.nodes.map((n) => n.id)));
    } else if (mod && key === 'g') {
      e.preventDefault();
      if (!readOnly) groupSelection();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Enter' && selected.size === 1 && !readOnly) {
      e.preventDefault();
      cardHandlers.onEnter([...selected][0]!);
    }
  };

  const onDoubleClick = (e: MouseEvent) => {
    if (readOnly || (e.target as Element).closest('.wb-card, .wb-group__label, .wb-edge-label, .wb-edge__hit, .wb-chrome')) return;
    addTextCard(toWorld(e.clientX, e.clientY));
  };

  // A file from the tree becomes a card; the pane around the board does not also take the drop.
  const onDragOver = (e: DragEvent) => {
    if (readOnly || !e.dataTransfer.types.includes(TREE_DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'link';
  };
  const onDrop = (e: DragEvent) => {
    const file = e.dataTransfer.getData(TREE_DRAG_TYPE) as WsPath;
    if (!file || readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    if (files.stat(file)?.kind !== 'file') return;
    const id = addCardAt(toWorld(e.clientX, e.clientY), { type: 'file', file });
    if (id) select(new Set([id]));
  };

  /* ------------------------------------------------------------------ render */
  const services = useMemo<BoardServices>(
    () => ({
      workspaceId,
      files,
      previews: createPreviewCache(props.readPreview),
      onOpen: props.onOpen,
      onLocate: setLocate,
      onFit: (id) => void fitToContentRef.current(id),
      boardPath: props.path,
      renderCardEditor: props.renderCardEditor,
      renderTextEditor: props.renderTextEditor,
      renderPage: props.renderPage,
      colorizeCode: props.colorizeCode,
    }),
    [workspaceId, files, props.readPreview, props.onOpen, props.path, props.renderCardEditor, props.renderTextEditor, props.renderPage, props.colorizeCode],
  );

  const single = selected.size === 1 && !overrides;
  const gap = config.grid * vp.zoom;
  const locating = locate ? nodeMap.get(locate) : undefined;

  // The same element objects while nothing they show changed, so a pan re-renders no card.
  const groupElements = useMemo(
    () =>
      visible.groups.map((g) => (
        <div
          key={g.id}
          className={`wb-group${selected.has(g.id) ? ' is-selected' : ''}${g.color !== undefined ? ' has-color' : ''}`}
          data-node-id={g.id}
          style={nodeStyle(g)}
          onPointerDown={(e) => (e.target as Element).closest('[data-group-handle], .wb-chrome') && cardHandlers.onPress(e, g.id)}
          onDoubleClick={(e) => (e.target as Element).closest('[data-group-handle]') && !readOnly && cardHandlers.onEnter(g.id)}
        >
          <GroupCard node={g} entered={entered === g.id} onLabel={(id, label) => doc.apply({ type: 'label', id, label }, { merge: `label:${id}` })} />
          {single && selected.has(g.id) && !readOnly && (
            <div className="wb-chrome">
              <Chrome id={g.id} handlers={cardHandlers} />
            </div>
          )}
        </div>
      )),
    [visible.groups, selected, entered, single, readOnly, cardHandlers, doc],
  );
  const cardElements = useMemo(
    () =>
      visible.cards.map((n) => (
        <CanvasNode
          key={n.id}
          node={n}
          selected={selected.has(n.id)}
          entered={entered === n.id}
          placeholder={!(entered === n.id || (upgraded.current.has(n.id) && liveDetail && (!lowDetail || isLiveCard(n))))}
          editable={single && selected.has(n.id) && !readOnly}
          handlers={cardHandlers}
        />
      )),
    // upgradeTick: the upgraded set (a ref) grew.
    [visible.cards, selected, entered, lowDetail, liveDetail, upgradeTick, single, readOnly, cardHandlers],
  );

  return (
    <BoardContext.Provider value={services}>
      <div
        ref={container}
        className={`whiteboard${lowDetail ? ' is-low-detail' : ''}${interaction.current.mode === 'pan' ? ' is-panning' : ''}`}
        data-testid="whiteboard"
        data-zoom={vp.zoom.toFixed(3)}
        tabIndex={0}
        style={{ backgroundSize: `${gap}px ${gap}px`, backgroundPosition: `${vp.x % gap}px ${vp.y % gap}px` }}
        onPointerDown={onBackgroundDown}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div className="wb-world" style={{ transform: `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.zoom})` }}>
          <div className="wb-groups">{groupElements}</div>
          {view && <ConnectorLayer edges={data.edges} nodes={nodeMap} view={view} selectedEdge={selectedEdge} editingEdge={editingEdge} draft={draft} lowDetail={lowDetail} handlers={edgeHandlers} />}
          <div className="wb-cards">{cardElements}</div>
          {marquee && <div className="wb-marquee" style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: `${marquee.width}px`, height: `${marquee.height}px` }} />}
        </div>

        <div className="wb-toolbar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {!readOnly && (
            <button type="button" onClick={() => addTextCard(viewCenter())} title="Add a card (double-click the board)">
              + Card
            </button>
          )}
          {!readOnly && videoUrl === null && (
            <button type="button" data-testid="add-video" onClick={() => setVideoUrl('')} title="Place a YouTube video on the board">
              + Video
            </button>
          )}
          {!readOnly && videoUrl !== null && (
            <input
              className="wb-toolbar__input"
              data-testid="video-url"
              autoFocus
              placeholder="YouTube link, then Enter"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              onBlur={() => !videoUrl && setVideoUrl(null)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') addVideo(videoUrl);
                else if (e.key === 'Escape') setVideoUrl(null);
              }}
            />
          )}
          {!readOnly && (
            <button type="button" disabled={selected.size === 0} onClick={groupSelection} title="Group the selection (Ctrl+G)">
              Group
            </button>
          )}
          <button type="button" data-testid="bundle-selection" disabled={selected.size === 0} onClick={() => props.onBundle([...selected])} title="Copy the selected cards, their files and the edges between them as context for an LLM">
            Bundle
          </button>
          {!readOnly && selectedText && (
            <button type="button" data-testid="extract-note" onClick={() => void extract(selectedText)} title="Move this card's text into a note file beside the board">
              Extract to Note
            </button>
          )}
          <span className="wb-toolbar__gap" />
          <button type="button" disabled={!props.canUndo} onClick={() => doc.undo()} title="Undo (Ctrl+Z)">
            Undo
          </button>
          <button type="button" disabled={!props.canRedo} onClick={() => doc.redo()} title="Redo (Ctrl+Shift+Z)">
            Redo
          </button>
          <span className="wb-toolbar__gap" />
          <button type="button" onClick={() => zoomBy(1 / ZOOM_BUTTON_STEP)} title="Zoom out">
            −
          </button>
          <span className="wb-toolbar__zoom">{`${Math.round(vp.zoom * 100)}%`}</span>
          <button type="button" onClick={() => zoomBy(ZOOM_BUTTON_STEP)} title="Zoom in">
            +
          </button>
          <button type="button" onClick={fit} title="Fit the board">
            Fit
          </button>
          {readOnly && <span className="wb-toolbar__note">Read-only</span>}
        </div>

        {notice && (
          <div className="wb-notice" role="alert" onPointerDown={(e) => e.stopPropagation()} onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}
        {locating?.type === 'file' && (
          <LocateDialog
            missing={locating.file}
            files={files}
            onPick={(file) => {
              setLocate(null);
              doc.apply({ type: 'replace', node: { ...locating, file } });
            }}
            onClose={() => setLocate(null)}
          />
        )}
      </div>
    </BoardContext.Provider>
  );
}
