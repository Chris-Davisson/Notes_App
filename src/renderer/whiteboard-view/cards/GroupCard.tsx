import { useEffect, useRef } from 'react';
import type { CanvasGroupNode } from '../../../contracts/canvas';

/** A JSON Canvas group: an outlined area with a label. Only the label takes the pointer; the area lets presses through to the board. */
export function GroupCard({ node, entered, onLabel }: { node: CanvasGroupNode; entered: boolean; onLabel(id: string, label: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (entered) input.current?.select();
  }, [entered]);
  return (
    <div className="wb-group__label" data-group-handle>
      {entered ? (
        <input ref={input} className="wb-group__input" data-card-body value={node.label ?? ''} placeholder="Group" onChange={(e) => onLabel(node.id, e.target.value)} />
      ) : (
        <span>{node.label || 'Group'}</span>
      )}
    </div>
  );
}
