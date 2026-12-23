import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import type { CanvasData, CanvasDocument, CanvasEdge, CanvasFileNode, CanvasGroupNode, CanvasNode as Node, CanvasRect, CanvasSide, CanvasTextNode } from '../../contracts/canvas';
import { hasImageDrop, mayHaveImage } from '../view-renderers/image-drop';
import { TREE_DRAG_TYPE, TREE_MULTI_DRAG_TYPE } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import type { RichTextEditorProps } from '../../contracts/rich-editor';
import type { WhiteboardFiles } from '../../contracts/views';
import type { WebMount } from '../../contracts/web-sandbox';
import {
  alignNodes,
  buildCanvasTemplate,
  canvasToMarkdown,
  canvasToSvg,
  cloneSubgraph,
  distributeNodes,
  layoutGrid,
  layoutLayered,
  layoutRadial,
  presentationFramesOf,
  snapRect,
  type AlignMode,
  type CanvasTemplateId,
  type SnapGuide,
} from '../../shared/canvas-layout';
import { behavior } from '../../shared/config';
import { TreeMenu } from '../file-tree/TreeMenu';
import { isSticker, stickerAction } from './sticker';
import { fileKindOf } from '../../shared/file-kind';
import { youtubeEmbedUrl } from '../../shared/youtube';
import { toWsPath, wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { Icon } from '../styles/Icon';
import { lengthToken } from '../tokens';
import {
  BoardMinimap,
  EmptyBoardLaunchpad,
  PresentationBar,
  QuickSpawnMenu,
  SelectionHud,
  type QuickSpawnState,
} from './BoardChrome';
import { CanvasNode, Chrome, nodeStyle, type CardHandlers } from './CanvasNode';
import { GroupCard } from './cards/GroupCard';
import { ConnectorLayer, type DraftEdge, type EdgeHandlers } from './ConnectorLayer';
import { BoardContext, createPreviewCache, type BoardServices, type Preview } from './context';
import { boundsOf, containsCenter, containsPoint, fitViewport, intersects, nearestSide, resized, visibleRect, zoomAt, type Point, type ResizeHandle, type Viewport } from './geometry';
import { extractInlineWebPage } from './inline-web';
import { LocateDialog } from './LocateDialog';
import { noteName } from './note-name';
import { onReveal } from '../view-renderers/reveal';
import { pdfCardFit, type PageSize } from './pdf-fit';
import { SHAPE_KEY, SHAPES, type ShapeSpec } from './shapes';

/** Cross-board in-app clipboard so copying cards + edges works across `.canvas` tabs. */
let boardClipboard: { nodes: Node[]; edges: CanvasEdge[] } | null = null;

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
  onBundle?(nodeIds: string[]): void;
  createNote(path: WsPath, text: string): Promise<boolean>;
  renderCardEditor(path: WsPath): ReactNode;
  renderTextEditor(props: RichTextEditorProps): ReactNode;
  renderPage(path: WsPath): ReactNode;
  renderArticle?(path: WsPath, text: string): ReactNode;
  colorizeCode(path: WsPath, text: string): Promise<string[]>;
  readPreview(path: WsPath): Promise<Preview>;
  /** A PDF's page sizes in points, or null when they cannot be read. */
  pdfPages(path: WsPath): Promise<PageSize[] | null>;
  mountInlineWeb(html: string): Promise<WebMount>;
  unmountInlineWeb(token: string): Promise<void>;
  /** Outgoing file references for building a workspace link graph on the board. */
  outgoingTargets?(path: WsPath): Promise<WsPath[]>;
  saveViewport(vp: Viewport): void;
  onReady(): void;
}

type Interaction =
  | { mode: 'none' }
  | { mode: 'pan'; lastX: number; lastY: number }
  | { mode: 'pending'; startX: number; startY: number; clone: boolean }
  | { mode: 'drag'; startX: number; startY: number; origins: Map<string, CanvasRect>; cloned?: { nodes: Node[]; edges: CanvasEdge[] } }
  /** `start` is the press in world space, so a board scrolled mid-resize keeps the handle under the pointer. */
  | { mode: 'resize'; start: Point; lastX: number; lastY: number; id: string; handle: ResizeHandle; initial: CanvasRect; current: CanvasRect | null }
  | { mode: 'marquee'; start: Point }
  | { mode: 'connect'; from: string; side: CanvasSide };

const INTERACTIVE = 'button, input, textarea, select, a[href], audio, video[controls], [data-no-drag]';
const PINCH_INTENSITY = 0.01;
const WHEEL_INTENSITY = 0.0015;
const WHEEL_STEP = 50;
const WHEEL_LINE = 16;
const ZOOM_STEP_LIMIT = 2;
const GESTURE_GAP_MS = 250;
const CONNECT_SLACK = 10;
const ZOOM_BUTTON_STEP = 1.25;
const VIDEO_CARD_SCALE = 2;
const VIDEO_ASPECT = 16 / 9;
const LIVE_KINDS = new Set(['html', 'pdf', 'video']);
const INLINE_WEB_WIDTH = 480;
const INLINE_WEB_HEIGHT = 340;

/** Cards whose content stays live down to `liveCardZoom`: pages, inline HTML widgets, PDFs, stickers, video files, YouTube links (Phase 5 decision 27). */
export function isLiveCard(n: Node): boolean {
  if (n.type === 'file') return LIVE_KINDS.has(fileKindOf(n.file)) || isSticker(n.file, n['x-sticker']);
  if (n.type === 'link') return youtubeEmbedUrl(n.url) !== null;
  return n.type === 'text' && extractInlineWebPage(n.text) !== null;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
const CULL_ZOOM_STEP = 1.25;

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

const MIN_SPARSENESS = 1 / 16;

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
      newShape: behavior('newShapeSize'),
      newSticky: behavior('newStickySize'),
      minCard: behavior('minCardSize'),
      upgradesPerFrame: behavior('cardUpgradesPerFrame'),
      detailCardBudget: behavior('detailCardBudget'),
      snapPx: behavior('canvasSnapPx'),
      cloneOffset: behavior('canvasCloneOffsetPx'),
      presentMs: behavior('presentationStepMs'),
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
  const flightRef = useRef<number | null>(null);

  const applyViewport = useCallback(
    (next: Viewport) => {
      const zoom = Math.min(Math.max(next.zoom, config.minZoom), config.maxZoom);
      const v = zoom === next.zoom ? next : { ...next, zoom };
      vpRef.current = v;
      setVp(v);
    },
    [config],
  );

  const flyToViewport = useCallback(
    (target: Viewport) => {
      if (flightRef.current !== null) cancelAnimationFrame(flightRef.current);
      const startVp = vpRef.current;
      const t0 = performance.now();
      const duration = Math.max(1, config.presentMs);
      const tick = (now: number) => {
        const raw = Math.min(1, (now - t0) / duration);
        const ease = 1 - (1 - raw) ** 3;
        applyViewport({
          x: startVp.x + (target.x - startVp.x) * ease,
          y: startVp.y + (target.y - startVp.y) * ease,
          zoom: startVp.zoom + (target.zoom - startVp.zoom) * ease,
        });
        if (raw < 1) flightRef.current = requestAnimationFrame(tick);
        else flightRef.current = null;
      };
      flightRef.current = requestAnimationFrame(tick);
    },
    [applyViewport, config.presentMs],
  );

  useEffect(
    () => () => {
      if (flightRef.current !== null) cancelAnimationFrame(flightRef.current);
    },
    [],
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

  useLayoutEffect(() => {
    if (!fitted.current && size) {
      fitted.current = true;
      fit();
    }
  }, [size, fit]);

  /* --------------------------------------------------------------- selection & UI state */
  const [selected, setSelected] = useState<ReadonlySet<string>>(EMPTY_SET);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [entered, setEntered] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<ReadonlyMap<string, CanvasRect> | null>(null);
  const [snapGuides, setSnapGuides] = useState<readonly SnapGuide[]>([]);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showMinimap, setShowMinimap] = useState(false);
  const [presentIndex, setPresentIndex] = useState<number | null>(null);
  const [quickSpawn, setQuickSpawn] = useState<QuickSpawnState | null>(null);
  const toolsId = useId();
  const toolsExtraRef = useRef<HTMLDivElement>(null);
  const [openMenu, setOpenMenu] = useState<'layout' | 'export' | 'shape' | null>(null);
  const [draft, setDraft] = useState<DraftEdge | null>(null);
  const [marquee, setMarquee] = useState<CanvasRect | null>(null);
  const [locate, setLocate] = useState<string | null>(null);
  const [imageMenu, setImageMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const imageAction = imageMenu && stickerAction(data.nodes.find((n) => n.id === imageMenu.id), doc);
  const [notice, setNotice] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const enteredRef = useRef(entered);
  enteredRef.current = entered;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const snapRef = useRef(snapEnabled);
  snapRef.current = snapEnabled;

  const nodes = useMemo(
    () => (overrides ? data.nodes.map((n) => (overrides.has(n.id) ? { ...n, ...overrides.get(n.id)! } : n)) : data.nodes),
    [data.nodes, overrides],
  );
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  useEffect(() => {
    if (!size?.width || !size.height) return;
    return onReveal(props.path, (_, { target }) => {
      if (!target) return;
      const edge = target.kind === 'edge' ? dataRef.current.edges.find((e) => e.id === target.id) : null;
      const ids = edge ? [edge.fromNode, edge.toNode] : target.kind === 'node' ? [target.id] : [];
      const bounds = boundsOf(dataRef.current.nodes.filter((node) => ids.includes(node.id)), config.groupPadding);
      if (!bounds) {
        setNotice('The matching item is no longer on this board.');
        return;
      }
      setSelected(edge ? EMPTY_SET : new Set(ids));
      setSelectedEdge(edge?.id ?? null);
      applyViewport(fitViewport(bounds, size, config.minZoom, 1));
    });
  }, [props.path, size, applyViewport, config]);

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

  const toScreenLocal = useCallback((clientX: number, clientY: number): Point => {
    const rect = container.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);

  const dragSet = useCallback((ids: ReadonlySet<string>): Map<string, CanvasRect> => {
    const all = dataRef.current.nodes;
    const out = new Map<string, CanvasRect>();
    const add = (n: Node) => {
      if (out.has(n.id) || n['x-locked'] === true) return;
      out.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
      if (n.type === 'group') for (const m of all) if (m.id !== n.id && containsCenter(n, m)) add(m);
    };
    for (const n of all) if (ids.has(n.id)) add(n);
    return out;
  }, []);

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
        case 'pending': {
          if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < config.dragThreshold) return;
          if (s.clone) {
            const cloned = cloneSubgraph(dataRef.current.nodes, dataRef.current.edges, selectedRef.current, { x: 0, y: 0 }, newId);
            if (cloned.nodes.length > 0 && doc.apply({ type: 'add', nodes: cloned.nodes, edges: cloned.edges })) {
              const nextSel = new Set(cloned.nodes.map((n) => n.id));
              setSelected(nextSel);
              const origins = new Map<string, CanvasRect>();
              for (const n of cloned.nodes) origins.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
              interaction.current = { mode: 'drag', startX: s.startX, startY: s.startY, origins, cloned };
              return;
            }
          }
          const origins = dragSet(selectedRef.current);
          if (origins.size === 0) {
            interaction.current = { mode: 'none' };
            return;
          }
          interaction.current = { mode: 'drag', startX: s.startX, startY: s.startY, origins };
          return;
        }
        case 'drag': {
          let dx = (e.clientX - s.startX) / zoom;
          let dy = (e.clientY - s.startY) / zoom;
          if (snapRef.current && !e.shiftKey && s.origins.size === 1 && dataRef.current.nodes.length <= 200) {
            const [[dragId, origin]] = [...s.origins.entries()] as [[string, CanvasRect]];
            const rawRect: CanvasRect = { ...origin, x: origin.x + dx, y: origin.y + dy };
            const others = dataRef.current.nodes.filter((n) => n.id !== dragId);
            const snapped = snapRect(rawRect, others, config.snapPx / zoom);
            dx = snapped.x - origin.x;
            dy = snapped.y - origin.y;
            setSnapGuides(snapped.guides);
          } else {
            setSnapGuides([]);
          }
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
    [applyViewport, config, doc, dragSet, resizeToPointer, toWorld],
  );

  const endRef = useRef<(e: PointerEvent) => void>(() => {});
  const onUp = useCallback(
    (e: PointerEvent) => {
      const s = interaction.current;
      interaction.current = { mode: 'none' };
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', endRef.current);
      window.removeEventListener('pointercancel', endRef.current);
      setSnapGuides([]);
      if (s.mode === 'drag') {
        const zoom = vpRef.current.zoom;
        let dx = (e.clientX - s.startX) / zoom;
        let dy = (e.clientY - s.startY) / zoom;
        if (snapRef.current && !e.shiftKey && s.origins.size === 1 && dataRef.current.nodes.length <= 200) {
          const [[dragId, origin]] = [...s.origins.entries()] as [[string, CanvasRect]];
          const snapped = snapRect({ ...origin, x: origin.x + dx, y: origin.y + dy }, dataRef.current.nodes.filter((n) => n.id !== dragId), config.snapPx / zoom);
          dx = snapped.x - origin.x;
          dy = snapped.y - origin.y;
        }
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
        const target =
          [...all].reverse().find((n) => n.type !== 'group' && n.id !== s.from && containsPoint(n, p, CONNECT_SLACK)) ??
          [...all].reverse().find((n) => n.type === 'group' && n.id !== s.from && containsPoint(n, p, CONNECT_SLACK));
        if (target) {
          doc.apply({ type: 'connect', edge: { id: newId(), fromNode: s.from, fromSide: s.side, toNode: target.id, toSide: nearestSide(target, p) } });
        } else if (!readOnlyRef.current) {
          // Dropped on empty space: open Quick-Spawn menu at drop point!
          setQuickSpawn({ fromNode: s.from, fromSide: s.side, world: p, screen: toScreenLocal(e.clientX, e.clientY) });
        }
      }
    },
    [config.snapPx, doc, onMove, toScreenLocal, toWorld],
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
        setQuickSpawn(null);
        setOpenMenu(null);
        const target = e.target as Element;
        if (enteredRef.current === id && target.closest('[data-card-body]') && !target.closest('.wb-file--sticker')) return;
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
        begin({ mode: 'pending', startX: e.clientX, startY: e.clientY, clone: e.altKey });
      },
      onResizeStart(e, id, handle) {
        if (e.button !== 0 || readOnlyRef.current) return;
        e.stopPropagation();
        const n = dataRef.current.nodes.find((m) => m.id === id);
        if (n && n['x-locked'] !== true) {
          begin({ mode: 'resize', start: toWorld(e.clientX, e.clientY), lastX: e.clientX, lastY: e.clientY, id, handle, initial: { x: n.x, y: n.y, width: n.width, height: n.height }, current: null });
        }
      },
      onConnectStart(e, id, side) {
        if (e.button !== 0 || readOnlyRef.current) return;
        e.stopPropagation();
        setQuickSpawn(null);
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
        setQuickSpawn(null);
        setOpenMenu(null);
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
    setQuickSpawn(null);
    setOpenMenu(null);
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
      if ((e.target as Element | null)?.closest?.('.wb-toolbar__extra:popover-open')) return;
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
      if (!zoomKey && (e.target as Element | null)?.closest?.('.is-entered [data-card-body]')) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? rect.height : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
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

  /* ------------------------------------------------------------------ edits & spatial ops */
  const viewCenter = useCallback(
    (): Point => (size ? toWorld((container.current?.getBoundingClientRect().left ?? 0) + size.width / 2, (container.current?.getBoundingClientRect().top ?? 0) + size.height / 2) : { x: 0, y: 0 }),
    [size, toWorld],
  );

  const addCardAt = useCallback(
    (center: Point, node: Partial<Node> & Pick<Node, 'type'>) => {
      const width = node.width ?? config.newCard.width;
      const height = node.height ?? config.newCard.height;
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

  const addShape = (spec: ShapeSpec) => {
    setOpenMenu(null);
    const { width, height } = spec.shape === 'sticky' ? config.newSticky : config.newShape;
    const center = viewCenter();
    const id = newId();
    const node = { id, type: 'text', text: '', x: center.x - width / 2, y: center.y - height / 2, width, height, color: spec.color, [SHAPE_KEY]: spec.shape } as Node;
    if (doc.apply({ type: 'add', nodes: [node] })) {
      select(new Set([id]));
      if (spec.shape === 'sticky') setEntered(id);
    }
    container.current?.focus({ preventScroll: true });
  };

  const addVideo = (raw: string) => {
    if (!youtubeEmbedUrl(raw)) {
      setNotice('Not a YouTube video link');
      return;
    }
    setVideoUrl(null);
    if (toolsExtraRef.current?.matches(':popover-open')) toolsExtraRef.current.hidePopover();
    const width = config.newCard.width * VIDEO_CARD_SCALE;
    const height = Math.round(width / VIDEO_ASPECT + lengthToken('size', 'card-header'));
    const center = viewCenter();
    const id = newId();
    if (doc.apply({ type: 'add', nodes: [{ id, type: 'link', url: raw.trim(), x: center.x - width / 2, y: center.y - height / 2, width, height }] })) select(new Set([id]));
    container.current?.focus({ preventScroll: true });
  };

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

  const duplicateSelection = () => {
    if (readOnly || selectedRef.current.size === 0) return;
    const off = config.cloneOffset;
    const cloned = cloneSubgraph(dataRef.current.nodes, dataRef.current.edges, selectedRef.current, { x: off, y: off }, newId);
    if (cloned.nodes.length > 0 && doc.apply({ type: 'add', nodes: cloned.nodes, edges: cloned.edges })) {
      select(new Set(cloned.nodes.map((n) => n.id)));
    }
  };

  const copySelection = (cut = false) => {
    if (selectedRef.current.size === 0) return;
    boardClipboard = cloneSubgraph(dataRef.current.nodes, dataRef.current.edges, selectedRef.current, { x: 0, y: 0 }, newId);
    if (cut && !readOnly) deleteSelection();
  };

  const pasteClipboard = () => {
    if (readOnly || !boardClipboard || boardClipboard.nodes.length === 0) return false;
    const box = boundsOf(boardClipboard.nodes, 0);
    const center = viewCenter();
    const dx = box ? center.x - (box.x + box.width / 2) : config.cloneOffset;
    const dy = box ? center.y - (box.y + box.height / 2) : config.cloneOffset;
    const fresh = cloneSubgraph(boardClipboard.nodes, boardClipboard.edges, new Set(boardClipboard.nodes.map((n) => n.id)), { x: dx, y: dy }, newId);
    if (doc.apply({ type: 'add', nodes: fresh.nodes, edges: fresh.edges })) {
      select(new Set(fresh.nodes.map((n) => n.id)));
      return true;
    }
    return false;
  };

  const branchFromSelected = (direction: 'right' | 'below' = 'right') => {
    if (readOnly || selectedRef.current.size !== 1) return;
    const source = dataRef.current.nodes.find((n) => selectedRef.current.has(n.id));
    if (!source) return;
    const { width, height } = config.newCard;
    const id = newId();
    const x = direction === 'right' ? source.x + source.width + 80 : source.x;
    const y = direction === 'right' ? source.y + (source.height - height) / 2 : source.y + source.height + 64;
    const edge: CanvasEdge = {
      id: newId(),
      fromNode: source.id,
      fromSide: direction === 'right' ? 'right' : 'bottom',
      toNode: id,
      toSide: direction === 'right' ? 'left' : 'top',
      ...(source.color ? { color: source.color } : {}),
    };
    if (doc.apply({ type: 'add', nodes: [{ id, type: 'text', text: '', x: Math.round(x), y: Math.round(y), width, height, ...(source.color ? { color: source.color } : {}) }], edges: [edge] })) {
      select(new Set([id]));
      setEntered(id);
    }
  };

  const runLayout = (kind: 'LR' | 'TB' | 'radial' | 'grid') => {
    setOpenMenu(null);
    if (readOnly) return;
    const subset = selectedRef.current.size >= 2 ? dataRef.current.nodes.filter((n) => selectedRef.current.has(n.id)) : dataRef.current.nodes;
    const positions =
      kind === 'LR' || kind === 'TB'
        ? layoutLayered(subset, dataRef.current.edges, kind)
        : kind === 'radial'
          ? layoutRadial(subset, dataRef.current.edges)
          : layoutGrid(subset);
    if (Object.keys(positions).length > 0) doc.apply({ type: 'move', positions });
  };

  const runAlign = (mode: AlignMode) => {
    if (readOnly || selectedRef.current.size < 2) return;
    const picked = dataRef.current.nodes.filter((n) => selectedRef.current.has(n.id));
    const positions = alignNodes(picked, mode);
    if (Object.keys(positions).length > 0) doc.apply({ type: 'move', positions });
  };

  const runDistribute = (axis: 'x' | 'y') => {
    if (readOnly || selectedRef.current.size < 3) return;
    const picked = dataRef.current.nodes.filter((n) => selectedRef.current.has(n.id));
    const positions = distributeNodes(picked, axis);
    if (Object.keys(positions).length > 0) doc.apply({ type: 'move', positions });
  };

  const applyTemplate = (templateId: CanvasTemplateId) => {
    if (readOnly) return;
    const built = buildCanvasTemplate(templateId, viewCenter(), newId);
    if (doc.apply({ type: 'add', nodes: built.nodes, edges: built.edges })) {
      requestAnimationFrame(fit);
    }
  };

  const populateWorkspaceGraph = async () => {
    if (readOnly) return;
    const candidates = files
      .files()
      .filter((f) => f !== props.path && (fileKindOf(f) === 'note' || fileKindOf(f) === 'html' || fileKindOf(f) === 'board'))
      .slice(0, 24);
    if (candidates.length === 0) {
      setNotice('No notes or pages found in this workspace yet.');
      return;
    }
    const idFor = new Map<WsPath, string>();
    const newNodes: Node[] = candidates.map((f, idx) => {
      const id = newId();
      idFor.set(f, id);
      return {
        id,
        type: 'file',
        file: f,
        x: (idx % 5) * 320,
        y: Math.floor(idx / 5) * 220,
        width: 260,
        height: 160,
        color: fileKindOf(f) === 'board' ? '6' : fileKindOf(f) === 'html' ? '5' : '4',
      };
    });
    const newEdges: CanvasEdge[] = [];
    const seenPairs = new Set<string>();
    for (const f of candidates) {
      const targets = props.outgoingTargets ? await props.outgoingTargets(f).catch(() => []) : [];
      for (const t of targets) {
        const targetId = idFor.get(t);
        const sourceId = idFor.get(f);
        if (sourceId && targetId && sourceId !== targetId) {
          const pair = `${sourceId}->${targetId}`;
          if (!seenPairs.has(pair)) {
            seenPairs.add(pair);
            newEdges.push({ id: newId(), fromNode: sourceId, toNode: targetId });
          }
        }
      }
    }
    const laidOut = layoutLayered(newNodes, newEdges, 'LR');
    const positioned = newNodes.map((n) => (laidOut[n.id] ? { ...n, x: laidOut[n.id]!.x, y: laidOut[n.id]!.y } : n));
    if (doc.apply({ type: 'add', nodes: positioned, edges: newEdges })) {
      requestAnimationFrame(fit);
    }
  };

  const exportBoard = async (format: 'svg' | 'md') => {
    setOpenMenu(null);
    const stem = wsBasename(props.path).replace(/\.canvas$/i, '');
    const wanted = wsJoin(wsDirname(props.path), `${stem}.${format}`);
    const target = files.stat(wanted) ? wsDuplicateName(wanted, (c) => files.stat(c) !== undefined) : wanted;

    let content: string;
    if (format === 'svg') {
      const styles = getComputedStyle(document.documentElement);
      const tok = (k: string) => styles.getPropertyValue(k).trim();
      content = canvasToSvg(dataRef.current, {
        bg: tok('--color-canvas-bg'),
        cardBg: tok('--color-card-bg'),
        cardBorder: tok('--color-card-border'),
        borderWidth: tok('--canvas-border') ? Number.parseFloat(tok('--canvas-border')) : undefined,
        groupBg: tok('--color-group-bg'),
        groupBorder: tok('--color-group-border'),
        text: tok('--color-text'),
        muted: tok('--color-text-muted'),
        edge: tok('--color-edge'),
        presets: {
          '1': tok('--color-canvas-1'),
          '2': tok('--color-canvas-2'),
          '3': tok('--color-canvas-3'),
          '4': tok('--color-canvas-4'),
          '5': tok('--color-canvas-5'),
          '6': tok('--color-canvas-6'),
        },
      });
    } else {
      content = canvasToMarkdown(stem, dataRef.current);
    }

    if (await props.createNote(target, content)) props.onOpen(target);
    else setNotice(`Could not export ${target}`);
  };

  const selectedNodes = useMemo(() => data.nodes.filter((n) => selected.has(n.id)), [data.nodes, selected]);
  const selectedEdgeObj = useMemo(() => (selectedEdge ? (data.edges.find((e) => e.id === selectedEdge) ?? null) : null), [data.edges, selectedEdge]);
  const selectedText = useMemo(() => (selectedNodes.length === 1 && selectedNodes[0]!.type === 'text' ? selectedNodes[0] : null), [selectedNodes]);

  const presentationFrames = useMemo(() => presentationFramesOf(data), [data]);
  const stepPresentation = useCallback(
    (nextIdx: number) => {
      if (!size || presentationFrames.length === 0) return;
      const clamped = Math.max(0, Math.min(presentationFrames.length - 1, nextIdx));
      setPresentIndex(clamped);
      const frame = presentationFrames[clamped]!;
      const padded: CanvasRect = { x: frame.rect.x - 40, y: frame.rect.y - 40, width: frame.rect.width + 80, height: frame.rect.height + 80 };
      flyToViewport(fitViewport(padded, size, config.minZoom, 1.4));
    },
    [size, presentationFrames, flyToViewport, config.minZoom],
  );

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
      const body = container.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"] .wb-file__body`);
      const border = lengthToken('size', 'hairline');
      const bodyWidth = body?.clientWidth || now.width - border * 2;
      const chrome = body ? now.height - body.clientHeight : lengthToken('size', 'card-header') + border * 2;
      const fittedRect = pdfCardFit(bodyWidth, pages, chrome);
      const width = Math.max(config.minCard.width, now.width - bodyWidth + fittedRect.bodyWidth);
      const height = Math.max(config.minCard.height, fittedRect.height);
      if (width !== now.width || height !== now.height) doc.apply({ type: 'resize', id, rect: { x: now.x, y: now.y, width, height } });
    },
    [doc, config, pdfPages],
  );
  fitToContentRef.current = fitToContent;

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('.wb-toolbar')) return;
    const mod = e.ctrlKey || e.metaKey;
    const inField = (e.target as Element).closest('input, textarea, .is-entered [data-card-body]');
    if (e.key === 'Escape') {
      e.preventDefault();
      if (quickSpawn) setQuickSpawn(null);
      else if (presentIndex !== null) setPresentIndex(null);
      else if (enteredRef.current) exit();
      else select(EMPTY_SET);
      return;
    }
    if (inField) return;

    if (presentIndex !== null) {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        stepPresentation(presentIndex + 1);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPresentation(presentIndex - 1);
        return;
      }
    }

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
    } else if (mod && key === 'd') {
      e.preventDefault();
      duplicateSelection();
    } else if (mod && key === 'c' && selected.size > 0) {
      e.preventDefault();
      copySelection(false);
    } else if (mod && key === 'x' && selected.size > 0) {
      e.preventDefault();
      copySelection(true);
    } else if (mod && key === 'v' && boardClipboard) {
      e.preventDefault();
      pasteClipboard();
    } else if (e.key === ']' && selected.size > 0 && !readOnly) {
      e.preventDefault();
      doc.apply({ type: 'reorder', nodeIds: [...selected], order: 'front' });
    } else if (e.key === '[' && selected.size > 0 && !readOnly) {
      e.preventDefault();
      doc.apply({ type: 'reorder', nodeIds: [...selected], order: 'back' });
    } else if (e.key === 'Tab' && selected.size === 1 && !readOnly) {
      e.preventDefault();
      branchFromSelected('right');
    } else if (e.key === 'Enter' && e.shiftKey && selected.size === 1 && !readOnly) {
      e.preventDefault();
      branchFromSelected('below');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Enter' && selected.size === 1 && !readOnly) {
      e.preventDefault();
      cardHandlers.onEnter([...selected][0]!);
    }
  };

  const onPaste = (e: ClipboardEvent) => {
    if (readOnly || (e.target as Element).closest('input, textarea, .is-entered [data-card-body]')) return;
    const pasted = e.clipboardData.getData('text/plain').trim();
    if (!pasted) {
      if (boardClipboard) {
        e.preventDefault();
        pasteClipboard();
      }
      return;
    }
    e.preventDefault();
    if (youtubeEmbedUrl(pasted)) {
      addVideo(pasted);
      return;
    }
    if (/^https?:\/\/\S+$/i.test(pasted)) {
      const id = addCardAt(viewCenter(), { type: 'link', url: pasted });
      if (id) select(new Set([id]));
      return;
    }
    if (extractInlineWebPage(pasted)) {
      const id = addCardAt(viewCenter(), { type: 'text', text: pasted, width: INLINE_WEB_WIDTH, height: INLINE_WEB_HEIGHT });
      if (id) select(new Set([id]));
      return;
    }
    const id = addCardAt(viewCenter(), { type: 'text', text: pasted });
    if (id) select(new Set([id]));
  };

  const onDoubleClick = (e: MouseEvent) => {
    if (readOnly || (e.target as Element).closest('.wb-card, .wb-group__label, .wb-edge-label, .wb-edge__hit, .wb-chrome')) return;
    addTextCard(toWorld(e.clientX, e.clientY));
  };

  const onDragOver = (e: DragEvent) => {
    if (readOnly || e.defaultPrevented || !mayHaveImage(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes(TREE_DRAG_TYPE) ? 'link' : 'copy';
  };
  const onDrop = async (e: DragEvent) => {
    if (readOnly || e.defaultPrevented || !hasImageDrop(e.dataTransfer)) return;
    const rawMulti = e.dataTransfer.getData(TREE_MULTI_DRAG_TYPE);
    const single = e.dataTransfer.getData(TREE_DRAG_TYPE) as WsPath;
    const candidates = rawMulti ? (rawMulti.split('\n').filter(Boolean) as WsPath[]) : single ? [single] : [];
    e.preventDefault();
    e.stopPropagation();
    const dropAt = toWorld(e.clientX, e.clientY);
    const validFiles = candidates.length
      ? candidates.filter((f) => files.stat(f)?.kind === 'file')
      : await files.importImages?.(e.dataTransfer, wsDirname(props.path));
    if (!validFiles?.length) return;
    if (validFiles.length === 1) {
      const id = addCardAt(dropAt, { type: 'file', file: validFiles[0]! });
      if (id) select(new Set([id]));
      return;
    }
    const { width, height } = config.newCard;
    const cols = Math.ceil(Math.sqrt(validFiles.length));
    const gapX = 32;
    const gapY = 32;
    const addedNodes: Node[] = validFiles.map((file, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return {
        id: newId(),
        type: 'file',
        file,
        x: Math.round(dropAt.x + col * (width + gapX) - width / 2),
        y: Math.round(dropAt.y + row * (height + gapY) - height / 2),
        width,
        height,
      };
    });
    if (doc.apply({ type: 'add', nodes: addedNodes })) {
      select(new Set(addedNodes.map((n) => n.id)));
    }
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
      onCardView: (id, view) => {
        if (!readOnlyRef.current) doc.apply({ type: 'style', nodeIds: [id], patch: { 'x-view': view } });
      },
      boardPath: props.path,
      renderCardEditor: props.renderCardEditor,
      renderTextEditor: props.renderTextEditor,
      renderPage: props.renderPage,
      renderArticle: props.renderArticle,
      mountInlineWeb: props.mountInlineWeb,
      unmountInlineWeb: props.unmountInlineWeb,
      colorizeCode: props.colorizeCode,
    }),
    [workspaceId, files, doc, props.readPreview, props.onOpen, props.path, props.renderCardEditor, props.renderTextEditor, props.renderPage, props.renderArticle, props.mountInlineWeb, props.unmountInlineWeb, props.colorizeCode],
  );

  const single = selected.size === 1 && !overrides;
  const gap = config.grid * vp.zoom;
  const locating = locate ? nodeMap.get(locate) : undefined;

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
        onPaste={onPaste}
        onContextMenu={(e) => {
          if (readOnly) return;
          const id = (e.target as Element).closest<HTMLElement>('.wb-card--file')?.dataset.nodeId;
          if (!id || !stickerAction(data.nodes.find((n) => n.id === id), doc)) return;
          e.preventDefault();
          select(new Set([id]));
          setImageMenu({ id, x: e.clientX, y: e.clientY });
        }}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {imageMenu && imageAction && <TreeMenu x={imageMenu.x} y={imageMenu.y} create={[]} items={[imageAction]} close={() => setImageMenu(null)} />}
        <div className="wb-world" style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}>
          <div className="wb-groups">{groupElements}</div>
          {view && (
            <ConnectorLayer
              edges={data.edges}
              nodes={nodeMap}
              view={view}
              selectedEdge={selectedEdge}
              editingEdge={editingEdge}
              draft={draft}
              guides={snapGuides}
              lowDetail={lowDetail}
              handlers={edgeHandlers}
            />
          )}
          <div className="wb-cards">{cardElements}</div>
          {marquee && <div className="wb-marquee" style={{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: `${marquee.width}px`, height: `${marquee.height}px` }} />}
        </div>

        {presentIndex === null && (
          <div className="wb-toolbar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {!readOnly && (
              <button type="button" onClick={() => addTextCard(viewCenter())} title="Add a card (double-click the board)">
                + Card
              </button>
            )}
            {!readOnly && (
              <div className="wb-dropdown-anchor">
                <button type="button" data-testid="add-shape" onClick={() => setOpenMenu((m) => (m === 'shape' ? null : 'shape'))} title="Add a sticky note, block or outline shape (put outlines over an image to annotate it)">
                  + Shape ▾
                </button>
                {openMenu === 'shape' && (
                  <div className="wb-dropdown">
                    {SHAPES.map((spec) => (
                      <button key={spec.shape} type="button" data-testid={`add-shape-${spec.shape}`} onClick={() => addShape(spec)}>
                        {spec.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button type="button" className="wb-toolbar__more" popoverTarget={toolsId} title="More board tools" aria-label="More board tools">
              <Icon name="more" />
            </button>
            <div ref={toolsExtraRef} id={toolsId} className="wb-toolbar__extra" popover="auto" onClick={(e) => {
              const button = (e.target as Element).closest('button');
              if (!button || button.matches('[data-testid="add-video"], [data-keep-open], .wb-dropdown-anchor > button') || !e.currentTarget.matches(':popover-open')) return;
              e.currentTarget.hidePopover();
            }} onToggle={(event) => {
              if (event.newState === 'closed') {
                setOpenMenu(null);
                setVideoUrl(null);
              }
            }}>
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
              {props.onBundle && <button type="button" data-testid="bundle-selection" disabled={selected.size === 0} onClick={() => props.onBundle?.([...selected])} title="Copy the selected cards, their files and the edges between them as context for an LLM">
                Bundle
              </button>}
              {!readOnly && selectedText && (
                <button type="button" data-testid="extract-note" onClick={() => void extract(selectedText)} title="Move this card's text into a note file beside the board">
                  Extract to Note
                </button>
              )}
              {!readOnly && data.nodes.length > 1 && (
                <div className="wb-dropdown-anchor">
                  <button type="button" onClick={() => setOpenMenu((m) => (m === 'layout' ? null : 'layout'))} title="Auto-layout cards">
                    Layout ▾
                  </button>
                  {openMenu === 'layout' && (
                    <div className="wb-dropdown">
                      <button type="button" onClick={() => runLayout('LR')}>
                        Layered Flow (Left → Right)
                      </button>
                      <button type="button" onClick={() => runLayout('TB')}>
                        Layered Flow (Top → Bottom)
                      </button>
                      <button type="button" onClick={() => runLayout('radial')}>
                        Radial Mind-Map
                      </button>
                      <button type="button" onClick={() => runLayout('grid')}>
                        Tidy Grid Pack
                      </button>
                    </div>
                  )}
                </div>
              )}
              {data.nodes.length > 0 && (
                <div className="wb-dropdown-anchor">
                  <button type="button" onClick={() => setOpenMenu((m) => (m === 'export' ? null : 'export'))} title="Export board to SVG or Markdown">
                    Export ▾
                  </button>
                  {openMenu === 'export' && (
                    <div className="wb-dropdown">
                      <button type="button" onClick={() => void exportBoard('svg')}>
                        Export Vector .svg
                      </button>
                      <button type="button" onClick={() => void exportBoard('md')}>
                        Export Canvas Doc .md
                      </button>
                    </div>
                  )}
                </div>
              )}
              <span className="wb-toolbar__gap" />
              <button type="button" disabled={!props.canUndo} onClick={() => doc.undo()} title="Undo (Ctrl+Z)">
                Undo
              </button>
              <button type="button" disabled={!props.canRedo} onClick={() => doc.redo()} title="Redo (Ctrl+Shift+Z)">
                Redo
              </button>
              <span className="wb-toolbar__gap" />
              <button type="button" className={snapEnabled ? 'is-active' : undefined} onClick={() => setSnapEnabled((s) => !s)} title="Toggle smart alignment snap guides">
                Snap
              </button>
              <button type="button" className={showMinimap ? 'is-active' : undefined} onClick={() => setShowMinimap((m) => !m)} title="Toggle bird's-eye minimap">
                Map
              </button>
              {presentationFrames.length > 0 && (
                <button type="button" onClick={() => stepPresentation(0)} title="Present groups/sections as an interactive spatial deck">
                  Present
                </button>
              )}
              <span className="wb-toolbar__gap" />
              <button type="button" data-keep-open onClick={() => zoomBy(1 / ZOOM_BUTTON_STEP)} title="Zoom out">
                −
              </button>
              <span className="wb-toolbar__zoom">{`${Math.round(vp.zoom * 100)}%`}</span>
              <button type="button" data-keep-open onClick={() => zoomBy(ZOOM_BUTTON_STEP)} title="Zoom in">
                +
              </button>
              <button type="button" onClick={fit} title="Fit the board">
                Fit
              </button>
              {readOnly && <span className="wb-toolbar__note">Read-only</span>}
            </div>
          </div>
        )}

        {!readOnly && presentIndex === null && !overrides && (selectedNodes.length > 0 || selectedEdgeObj) && (
          <SelectionHud
            selectedNodes={selectedNodes}
            selectedEdge={selectedEdgeObj}
            onColor={(color) =>
              doc.apply({
                type: 'style',
                ...(selectedEdgeObj ? { edgeIds: [selectedEdgeObj.id] } : { nodeIds: selectedNodes.map((n) => n.id) }),
                patch: { color },
              })
            }
            onEdgeStyle={(patch) => selectedEdgeObj && doc.apply({ type: 'style', edgeIds: [selectedEdgeObj.id], patch })}
            onEditEdgeLabel={() => selectedEdgeObj && edgeHandlers.onEdgeEdit(selectedEdgeObj.id)}
            onDuplicate={duplicateSelection}
            onReorder={(order) => doc.apply({ type: 'reorder', nodeIds: selectedNodes.map((n) => n.id), order })}
            onToggleLock={() => {
              const cur = selectedNodes[0];
              if (!cur) return;
              doc.apply({ type: 'style', nodeIds: [cur.id], patch: { 'x-locked': cur['x-locked'] === true ? undefined : true } });
            }}
            onBranch={() => branchFromSelected('right')}
            onAlign={runAlign}
            onDistribute={runDistribute}
            onLayout={runLayout}
          />
        )}

        {quickSpawn && (
          <QuickSpawnMenu
            state={quickSpawn}
            files={() => files.files()}
            onSpawnText={(title) => {
              const qs = quickSpawn;
              setQuickSpawn(null);
              const { width, height } = config.newCard;
              const id = newId();
              const node: CanvasTextNode = {
                id,
                type: 'text',
                text: title ? `### ${title}\n` : '',
                x: Math.round(qs.world.x - width / 2),
                y: Math.round(qs.world.y - height / 2),
                width,
                height,
              };
              const edge: CanvasEdge = {
                id: newId(),
                fromNode: qs.fromNode,
                fromSide: qs.fromSide,
                toNode: id,
                toSide: nearestSide(node, qs.world),
              };
              if (doc.apply({ type: 'add', nodes: [node], edges: [edge] })) {
                select(new Set([id]));
                setEntered(id);
              }
            }}
            onSpawnNewNote={async (title) => {
              const qs = quickSpawn;
              setQuickSpawn(null);
              const wanted = wsJoin(wsDirname(props.path), `${noteName(title)}.md`);
              const target = files.stat(wanted) ? wsDuplicateName(wanted, (c) => files.stat(c) !== undefined) : wanted;
              if (!(await props.createNote(target, `# ${title}\n`))) {
                setNotice(`Could not create ${target}`);
                return;
              }
              const { width, height } = config.newCard;
              const id = newId();
              const node: CanvasFileNode = {
                id,
                type: 'file',
                file: target,
                x: Math.round(qs.world.x - width / 2),
                y: Math.round(qs.world.y - height / 2),
                width,
                height,
              };
              const edge: CanvasEdge = { id: newId(), fromNode: qs.fromNode, fromSide: qs.fromSide, toNode: id };
              if (doc.apply({ type: 'add', nodes: [node], edges: [edge] })) select(new Set([id]));
            }}
            onSpawnFile={(file) => {
              const qs = quickSpawn;
              setQuickSpawn(null);
              const { width, height } = config.newCard;
              const id = newId();
              const node: CanvasFileNode = {
                id,
                type: 'file',
                file,
                x: Math.round(qs.world.x - width / 2),
                y: Math.round(qs.world.y - height / 2),
                width,
                height,
              };
              const edge: CanvasEdge = { id: newId(), fromNode: qs.fromNode, fromSide: qs.fromSide, toNode: id };
              if (doc.apply({ type: 'add', nodes: [node], edges: [edge] })) select(new Set([id]));
            }}
            onClose={() => setQuickSpawn(null)}
          />
        )}

        {showMinimap && (
          <BoardMinimap
            data={data}
            vp={vp}
            size={size}
            onJump={(worldCenter) => {
              if (!size) return;
              const z = vpRef.current.zoom;
              applyViewport({ x: size.width / 2 - worldCenter.x * z, y: size.height / 2 - worldCenter.y * z, zoom: z });
            }}
          />
        )}

        {presentIndex !== null && (
          <PresentationBar frames={presentationFrames} index={presentIndex} onSelect={stepPresentation} onExit={() => setPresentIndex(null)} />
        )}

        {!readOnly && data.nodes.length === 0 && (
          <EmptyBoardLaunchpad onTemplate={applyTemplate} onPopulateWorkspaceGraph={() => void populateWorkspaceGraph()} />
        )}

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
