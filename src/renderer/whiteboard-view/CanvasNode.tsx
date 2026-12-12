import { memo, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { CanvasNode as Node, CanvasSide } from '../../contracts/canvas';
import { FileCard } from './cards/FileCard';
import { LinkCard } from './cards/LinkCard';
import { TextCard } from './cards/TextCard';
import type { ResizeHandle } from './geometry';
import { isOutline, shapeOf, type CardShape } from './shapes';

/** Every callback takes ids and is stable, so panning, zooming or dragging one card never re-renders the others (ported from StrataCanvas `CanvasNode.tsx`). */
export interface CardHandlers {
  onPress(e: ReactPointerEvent, id: string): void;
  onResizeStart(e: ReactPointerEvent, id: string, handle: ResizeHandle): void;
  onConnectStart(e: ReactPointerEvent, id: string, side: CanvasSide): void;
  onEnter(id: string): void;
  onEditText(id: string, text: string): void;
  /** A resize handle double-clicked: a PDF card fits its pages (others ignore it). */
  onFit(id: string): void;
}

const SIDES: CanvasSide[] = ['top', 'right', 'bottom', 'left'];
const HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const PRESET = /^[1-6]$/;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** A node's JSON Canvas color as a CSS value: a preset token or the file's hex color. */
export function colorOf(color: unknown): string | undefined {
  if (typeof color !== 'string') return undefined;
  if (PRESET.test(color)) return `var(--color-canvas-${color})`;
  return HEX.test(color) ? color : undefined;
}

export function nodeStyle(node: Node): CSSProperties {
  const color = colorOf(node.color);
  return {
    transform: `translate(${node.x}px, ${node.y}px)`,
    width: `${node.width}px`,
    height: `${node.height}px`,
    ...(color ? ({ '--node-color': color } as CSSProperties) : {}),
  };
}

interface Props {
  node: Node;
  selected: boolean;
  entered: boolean;
  /** Below `lowDetailZoom` (`liveCardZoom` for live cards), or not yet upgraded: a plain block. */
  placeholder: boolean;
  /** Ports and resize handles shown (selected alone, board editable). */
  editable: boolean;
  handlers: CardHandlers;
}

/** One card: text, file or link. Groups render in their own layer (GroupNode). */
export const CanvasNode = memo(function CanvasNode({ node, selected, entered, placeholder, editable, handlers }: Props) {
  const shape = shapeOf(node);
  const cls = [
    'wb-card',
    `wb-card--${node.type}`,
    shape && `wb-card--shape wb-shape--${shape}`,
    isOutline(shape) && 'wb-card--outline',
    selected && 'is-selected',
    entered && 'is-entered',
    placeholder && 'is-placeholder',
    node.color !== undefined && 'has-color',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} data-node-id={node.id} style={nodeStyle(node)} onPointerDown={(e) => handlers.onPress(e, node.id)} onDoubleClick={() => handlers.onEnter(node.id)}>
      {isOutline(shape) && <ShapeOutline shape={shape} width={node.width} height={node.height} />}
      {!placeholder && (
        <>
          {node.type === 'text' && <TextCard node={node} entered={entered} onEnter={handlers.onEnter} onEditText={handlers.onEditText} />}
          {node.type === 'file' && <FileCard node={node} entered={entered} />}
          {node.type === 'link' && <LinkCard node={node} entered={entered} />}
        </>
      )}
      {editable && !entered && <Chrome id={node.id} handlers={handlers} />}
    </div>
  );
});

/** An outline shape's stroke at the card's own size; a wide clear stroke under it is the hit area. */
function ShapeOutline({ shape, width: w, height: h }: { shape: Exclude<CardShape, 'sticky' | 'block'>; width: number; height: number }) {
  const path =
    shape === 'rect'
      ? `M0 0H${w}V${h}H0Z`
      : shape === 'diamond'
        ? `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`
        : `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 0 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 0 0 ${h / 2}Z`;
  return (
    <svg className="wb-shape" viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <path className="wb-shape__hit" d={path} />
      <path className="wb-shape__line" d={path} />
    </svg>
  );
}

/** Connection ports and resize handles, shared with groups. */
export function Chrome({ id, handlers }: { id: string; handlers: CardHandlers }) {
  return (
    <>
      {SIDES.map((side) => (
        <div key={side} className={`wb-port wb-port--${side}`} data-no-drag title="Drag to connect" onPointerDown={(e) => handlers.onConnectStart(e, id, side)} />
      ))}
      {HANDLES.map((h) => (
        <div
          key={h}
          className={`wb-handle wb-handle--${h}`}
          data-no-drag
          onPointerDown={(e) => handlers.onResizeStart(e, id, h)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            handlers.onFit(id);
          }}
        />
      ))}
    </>
  );
}
