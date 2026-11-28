import type { ConflictBarProps } from '../../contracts/views';
import './conflict-bar.css';

/**
 * Block: conflict-bar (renderer). Accept Disk / Keep Mine (VISION Clarification 4).
 * Autosave stays held until one is chosen. While conflicts on the file recur
 * (`fatigue.ts`), the bar collapses to an indicator for the pane header.
 */
export function ConflictBar({ disk, collapsed, onResolve, onExpand }: ConflictBarProps) {
  const message = disk ? 'This file changed on disk while you had unsaved edits.' : 'This file was deleted or moved on disk.';
  if (collapsed) {
    return (
      <button
        type="button"
        className="conflict-bar__indicator"
        title={`${message} Your unsaved text is kept in History. Click to choose now.`}
        data-testid="conflict-indicator"
        onClick={onExpand}
      >
        Conflict
      </button>
    );
  }
  return (
    <div className="conflict-bar" role="alert" data-testid="conflict-bar">
      <span className="conflict-bar__message">{message}</span>
      <button type="button" onClick={() => onResolve('acceptDisk')}>
        {disk ? 'Accept Disk' : 'Close'}
      </button>
      <button type="button" className="is-primary" onClick={() => onResolve('keepMine')}>
        {disk ? 'Keep Mine' : 'Save Mine'}
      </button>
    </div>
  );
}
