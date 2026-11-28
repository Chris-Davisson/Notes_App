import { useMemo, useState } from 'react';
import type { NormalizationBarProps } from '../../contracts/views';
import { changedLines, lineDiff } from './line-diff';
import './conflict-bar.css';

/**
 * Block: conflict-bar. A rich-editor save that would rewrite the whole file
 * (VISION Clarification 1, "Block-range fallback rule"), held until the user
 * chooses, so a normalization sweep never lands unseen (Phase 4 decision 5).
 */
export function NormalizationBar({ reason, before, after, onSave, onKeepEditing }: NormalizationBarProps) {
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  const count = changedLines(lines);
  return (
    <div className="conflict-bar conflict-bar--normalize" role="alert" data-testid="normalization-bar">
      <div className="conflict-bar__row">
        <span className="conflict-bar__message" title={reason}>
          This edit can only be saved by rewriting the whole file ({count} changed {count === 1 ? 'line' : 'lines'}).
        </span>
        <button type="button" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide changes' : 'Show changes'}
        </button>
        <button type="button" onClick={onKeepEditing}>
          Keep editing
        </button>
        <button type="button" className="is-primary" onClick={onSave}>
          Save anyway
        </button>
      </div>
      {open && (
        <pre className="conflict-bar__diff" data-testid="normalization-diff">
          {lines.map((l, i) => (
            <span key={i} className={`conflict-bar__line is-${l.kind}`}>
              {l.kind === 'removed' ? '- ' : l.kind === 'added' ? '+ ' : l.kind === 'gap' ? '' : '  '}
              {l.text}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
}
