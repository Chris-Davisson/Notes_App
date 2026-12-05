import { useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasData, CanvasEdge, CanvasNode, CanvasSide } from '../../contracts/canvas';
import type { WsPath } from '../../contracts/paths';
import {
  type AlignMode,
  type CanvasTemplateId,
  type PresentationFrame,
} from '../../shared/canvas-layout';
import { fuzzyScore } from '../command-palette/registry';
import type { Point, Viewport } from './geometry';

const PRESET_SLOTS = ['1', '2', '3', '4', '5', '6'] as const;

export interface SelectionHudProps {
  selectedNodes: CanvasNode[];
  selectedEdge: CanvasEdge | null;
  onColor(color: string | undefined): void;
  onEdgeStyle(patch: Record<string, string | undefined>): void;
  onEditEdgeLabel(): void;
  onDuplicate(): void;
  onReorder(order: 'front' | 'back'): void;
  onToggleLock(): void;
  onBranch(): void;
  onAlign(mode: AlignMode): void;
  onDistribute(axis: 'x' | 'y'): void;
  onLayout(kind: 'LR' | 'TB' | 'radial' | 'grid'): void;
}

export function SelectionHud(props: SelectionHudProps) {
  const { selectedNodes, selectedEdge } = props;
  if (selectedNodes.length === 0 && !selectedEdge) return null;

  const activeColor = selectedEdge ? selectedEdge.color : selectedNodes.length === 1 ? selectedNodes[0]!.color : undefined;
  const single = selectedNodes.length === 1 ? selectedNodes[0]! : null;
  const locked = single ? single['x-locked'] === true : false;

  return (
    <div className="wb-hud" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="wb-hud__swatches" role="group" aria-label="Color">
        {PRESET_SLOTS.map((slot) => (
          <button
            key={slot}
            type="button"
            className={`wb-swatch wb-swatch--${slot}${activeColor === slot ? ' is-active' : ''}`}
            title={`Color ${slot}`}
            onClick={() => props.onColor(slot)}
          />
        ))}
        <button type="button" className="wb-hud__btn" title="Clear color" onClick={() => props.onColor(undefined)}>
          ⊘
        </button>
      </div>

      {selectedEdge && (
        <>
          <span className="wb-hud__sep" />
          <button
            type="button"
            className={`wb-hud__btn${selectedEdge.fromEnd !== 'arrow' && (selectedEdge.toEnd ?? 'arrow') === 'none' ? ' is-active' : ''}`}
            title="Plain line"
            onClick={() => props.onEdgeStyle({ fromEnd: 'none', toEnd: 'none' })}
          >
            —
          </button>
          <button
            type="button"
            className={`wb-hud__btn${selectedEdge.fromEnd !== 'arrow' && (selectedEdge.toEnd ?? 'arrow') === 'arrow' ? ' is-active' : ''}`}
            title="One-way arrow"
            onClick={() => props.onEdgeStyle({ fromEnd: undefined, toEnd: 'arrow' })}
          >
            →
          </button>
          <button
            type="button"
            className={`wb-hud__btn${selectedEdge.fromEnd === 'arrow' && (selectedEdge.toEnd ?? 'arrow') === 'arrow' ? ' is-active' : ''}`}
            title="Bidirectional arrow"
            onClick={() => props.onEdgeStyle({ fromEnd: 'arrow', toEnd: 'arrow' })}
          >
            ↔
          </button>
          <span className="wb-hud__sep" />
          {(['bezier', 'step', 'straight'] as const).map((curve) => (
            <button
              key={curve}
              type="button"
              className={`wb-hud__btn${(selectedEdge['x-curve'] ?? 'bezier') === curve ? ' is-active' : ''}`}
              onClick={() => props.onEdgeStyle({ 'x-curve': curve === 'bezier' ? undefined : curve })}
            >
              {curve === 'bezier' ? 'Curve' : curve === 'step' ? 'Step' : 'Line'}
            </button>
          ))}
          <span className="wb-hud__sep" />
          {(['solid', 'dashed', 'dotted', 'animated'] as const).map((line) => (
            <button
              key={line}
              type="button"
              className={`wb-hud__btn${(selectedEdge['x-line'] ?? 'solid') === line ? ' is-active' : ''}`}
              onClick={() => props.onEdgeStyle({ 'x-line': line === 'solid' ? undefined : line })}
            >
              {line === 'animated' ? '⚡ Flow' : line[0]!.toUpperCase() + line.slice(1)}
            </button>
          ))}
          <button type="button" className="wb-hud__btn" onClick={props.onEditEdgeLabel}>
            Label
          </button>
        </>
      )}

      {single && (
        <>
          <span className="wb-hud__sep" />
          <button type="button" className="wb-hud__btn" title="Spawn connected card (Tab)" onClick={props.onBranch}>
            + Branch
          </button>
          <button type="button" className="wb-hud__btn" title="Duplicate (Mod+D)" onClick={props.onDuplicate}>
            Duplicate
          </button>
          <button type="button" className="wb-hud__btn" title="Bring to front (])" onClick={() => props.onReorder('front')}>
            Front
          </button>
          <button type="button" className="wb-hud__btn" title="Send to back ([)" onClick={() => props.onReorder('back')}>
            Back
          </button>
          <button type="button" className={`wb-hud__btn${locked ? ' is-active' : ''}`} title="Lock/unlock position" onClick={props.onToggleLock}>
            {locked ? 'Unlock' : 'Lock'}
          </button>
        </>
      )}

      {selectedNodes.length >= 2 && (
        <>
          <span className="wb-hud__sep" />
          <button type="button" className="wb-hud__btn" title="Align left" onClick={() => props.onAlign('left')}>
            ⇤
          </button>
          <button type="button" className="wb-hud__btn" title="Align horizontal center" onClick={() => props.onAlign('centerX')}>
            ⫿
          </button>
          <button type="button" className="wb-hud__btn" title="Align right" onClick={() => props.onAlign('right')}>
            ⇥
          </button>
          <button type="button" className="wb-hud__btn" title="Align top" onClick={() => props.onAlign('top')}>
            ⤒
          </button>
          <button type="button" className="wb-hud__btn" title="Align vertical middle" onClick={() => props.onAlign('centerY')}>
            —
          </button>
          <button type="button" className="wb-hud__btn" title="Align bottom" onClick={() => props.onAlign('bottom')}>
            ⤓
          </button>
          {selectedNodes.length >= 3 && (
            <>
              <button type="button" className="wb-hud__btn" title="Distribute horizontally" onClick={() => props.onDistribute('x')}>
                ↔ Dist
              </button>
              <button type="button" className="wb-hud__btn" title="Distribute vertically" onClick={() => props.onDistribute('y')}>
                ↕ Dist
              </button>
            </>
          )}
          <span className="wb-hud__sep" />
          <button type="button" className="wb-hud__btn" onClick={() => props.onLayout('LR')}>
            Flow →
          </button>
          <button type="button" className="wb-hud__btn" onClick={() => props.onLayout('TB')}>
            Flow ↓
          </button>
          <button type="button" className="wb-hud__btn" onClick={() => props.onLayout('grid')}>
            Grid
          </button>
          <button type="button" className="wb-hud__btn" onClick={props.onDuplicate}>
            Duplicate
          </button>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Quick-Spawn Connection Popover */

export interface QuickSpawnState {
  fromNode: string;
  fromSide: CanvasSide;
  world: Point;
  screen: Point;
}

export function QuickSpawnMenu({
  state,
  files,
  onSpawnText,
  onSpawnNewNote,
  onSpawnFile,
  onClose,
}: {
  state: QuickSpawnState;
  files: () => WsPath[];
  onSpawnText(initialText: string): void;
  onSpawnNewNote(title: string): void;
  onSpawnFile(file: WsPath): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const matches = useMemo(() => {
    const all = files();
    const q = query.trim();
    if (!q) return all.slice(0, 8);
    return all
      .flatMap((f) => {
        const s = fuzzyScore(q, f);
        return s === null ? [] : [{ f, s }];
      })
      .sort((a, b) => b.s - a.s)
      .slice(0, 8)
      .map((x) => x.f);
  }, [files, query]);

  return (
    <div
      className="wb-quick-spawn"
      style={{ left: `${Math.max(12, state.screen.x - 120)}px`, top: `${Math.max(44, state.screen.y - 16)}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="wb-quick-spawn__title">Connect to new or existing item</div>
      <input
        ref={inputRef}
        className="wb-dialog__input"
        placeholder="Card title or search workspace file…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
          else if (e.key === 'Enter') onSpawnText(query.trim());
        }}
      />
      <div className="wb-quick-spawn__actions">
        <button type="button" className="wb-hud__btn is-active" onClick={() => onSpawnText(query.trim())}>
          + Text Card
        </button>
        <button type="button" className="wb-hud__btn" onClick={() => onSpawnNewNote(query.trim() || 'Connected Note')}>
          + New .md Note
        </button>
        <button type="button" className="wb-hud__btn" onClick={onClose}>
          Cancel
        </button>
      </div>
      {matches.length > 0 && (
        <ul className="wb-dialog__list">
          {matches.map((f) => (
            <li key={f}>
              <button type="button" onClick={() => onSpawnFile(f)}>
                {f}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Bird's-Eye Canvas Minimap */

export function BoardMinimap({
  data,
  vp,
  size,
  onJump,
}: {
  data: CanvasData;
  vp: Viewport;
  size: { width: number; height: number } | null;
  onJump(worldCenter: Point): void;
}) {
  const cvsRef = useRef<HTMLCanvasElement>(null);

  const worldBounds = useMemo(() => {
    if (data.nodes.length === 0) return { x: -500, y: -400, w: 1000, h: 800 };
    const pad = 120;
    const minX = Math.min(...data.nodes.map((n) => n.x)) - pad;
    const minY = Math.min(...data.nodes.map((n) => n.y)) - pad;
    const maxX = Math.max(...data.nodes.map((n) => n.x + n.width)) + pad;
    const maxY = Math.max(...data.nodes.map((n) => n.y + n.height)) + pad;
    return { x: minX, y: minY, w: Math.max(400, maxX - minX), h: Math.max(300, maxY - minY) };
  }, [data.nodes]);

  useEffect(() => {
    const cvs = cvsRef.current;
    if (!cvs || !size) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = cvs.clientWidth || 184;
    const ch = cvs.clientHeight || 124;
    if (cvs.width !== Math.round(cw * dpr) || cvs.height !== Math.round(ch * dpr)) {
      cvs.width = Math.round(cw * dpr);
      cvs.height = Math.round(ch * dpr);
    }
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const styles = getComputedStyle(document.documentElement);
    const cardFill = styles.getPropertyValue('--color-border-strong').trim();
    const groupStroke = styles.getPropertyValue('--color-text-faint').trim();
    const accent = styles.getPropertyValue('--color-accent').trim();
    const slotColors: Record<string, string> = {};
    for (const s of PRESET_SLOTS) slotColors[s] = styles.getPropertyValue(`--color-canvas-${s}`).trim();

    const scale = Math.min(cw / worldBounds.w, ch / worldBounds.h);
    const ox = (cw - worldBounds.w * scale) / 2;
    const oy = (ch - worldBounds.h * scale) / 2;

    for (const n of data.nodes) {
      const rx = ox + (n.x - worldBounds.x) * scale;
      const ry = oy + (n.y - worldBounds.y) * scale;
      const rw = Math.max(2, n.width * scale);
      const rh = Math.max(2, n.height * scale);
      if (n.type === 'group') {
        ctx.strokeStyle = (n.color && slotColors[n.color]) || groupStroke;
        ctx.lineWidth = 1;
        ctx.strokeRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = (n.color && slotColors[n.color]) || cardFill;
        ctx.fillRect(rx, ry, rw, rh);
      }
    }

    // Current viewport lens
    const vx = -vp.x / vp.zoom;
    const vy = -vp.y / vp.zoom;
    const vw = size.width / vp.zoom;
    const vh = size.height / vp.zoom;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + (vx - worldBounds.x) * scale, oy + (vy - worldBounds.y) * scale, Math.max(6, vw * scale), Math.max(6, vh * scale));
  }, [data.nodes, vp, size, worldBounds]);

  const jumpFromEvent = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const cw = rect.width || 184;
    const ch = rect.height || 124;
    const scale = Math.min(cw / worldBounds.w, ch / worldBounds.h);
    const ox = (cw - worldBounds.w * scale) / 2;
    const oy = (ch - worldBounds.h * scale) / 2;
    const wx = worldBounds.x + (clientX - rect.left - ox) / scale;
    const wy = worldBounds.y + (clientY - rect.top - oy) / scale;
    onJump({ x: wx, y: wy });
  };

  return (
    <div className="wb-minimap" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <canvas
        ref={cvsRef}
        className="wb-minimap__canvas"
        onPointerDown={(e) => {
          const el = e.currentTarget;
          jumpFromEvent(e.clientX, e.clientY, el);
          const move = (ev: PointerEvent) => jumpFromEvent(ev.clientX, ev.clientY, el);
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- Presentation Mode Bar */

export function PresentationBar({
  frames,
  index,
  onSelect,
  onExit,
}: {
  frames: readonly PresentationFrame[];
  index: number;
  onSelect(nextIndex: number): void;
  onExit(): void;
}) {
  if (frames.length === 0) return null;
  const cur = frames[index] ?? frames[0]!;
  return (
    <div className="wb-present-bar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <button type="button" className="wb-hud__btn" disabled={index <= 0} onClick={() => onSelect(index - 1)}>
        ← Prev
      </button>
      <select
        className="wb-present-bar__select"
        value={index}
        onChange={(e) => onSelect(Number(e.target.value))}
      >
        {frames.map((f, idx) => (
          <option key={f.id} value={idx}>
            {`${idx + 1}/${frames.length} — ${f.title}`}
          </option>
        ))}
      </select>
      <button type="button" className="wb-hud__btn" disabled={index >= frames.length - 1} onClick={() => onSelect(index + 1)}>
        Next →
      </button>
      <span className="wb-hud__sep" />
      <span className="wb-present-bar__title">{cur.title}</span>
      <button type="button" className="wb-hud__btn" onClick={onExit}>
        Exit Deck (Esc)
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- Empty Board Canvas Doc Launchpad */

export function EmptyBoardLaunchpad({
  onTemplate,
  onPopulateWorkspaceGraph,
}: {
  onTemplate(id: CanvasTemplateId): void;
  onPopulateWorkspaceGraph(): void;
}) {
  return (
    <div className="wb-launchpad" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <span className="wb-launchpad__label">Canvas Doc Blueprints:</span>
      <button type="button" className="wb-hud__btn" onClick={() => onTemplate('architecture')}>
        + System Architecture
      </button>
      <button type="button" className="wb-hud__btn" onClick={() => onTemplate('research')}>
        + Research Synthesis
      </button>
      <button type="button" className="wb-hud__btn" onClick={() => onTemplate('roadmap')}>
        + Sprint Roadmap
      </button>
      <button type="button" className="wb-hud__btn" onClick={() => onTemplate('mindmap')}>
        + Mind Map
      </button>
      <button type="button" className="wb-hud__btn is-active" onClick={onPopulateWorkspaceGraph}>
        + Workspace Link Graph
      </button>
    </div>
  );
}
