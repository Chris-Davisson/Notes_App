import { useEffect, useState } from 'react';
import type { ReattachCandidate } from '../../contracts/access';
import type { OperationSummary } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { api } from '../ipc';

/** Recent Operations (VISION Clarification 8): every workspace operation with Undo, newest first. */
export function RecentOperations({ onUndone, onShowHistory }: { onUndone(op: OperationSummary): void; onShowHistory(path: WsPath): void }) {
  const [ops, setOps] = useState<OperationSummary[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<{ op: OperationSummary; changed: WsPath[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api.invoke('ops:list').then((list) => live && setOps(list));
    const off = api.on('ops:changed', setOps);
    return () => {
      live = false;
      off();
    };
  }, []);

  const undo = async (op: OperationSummary, force: boolean) => {
    setError(null);
    setConfirm(null);
    const result = await api.invoke('ops:undo', op.id, force);
    if (result.ok) onUndone(op);
    else if (result.reason === 'changedSince') setConfirm({ op, changed: result.changed });
    else setError(`Undo failed: ${result.message ?? result.reason}`);
  };

  if (ops.length === 0) return null;
  return (
    <section className="recent-ops" data-testid="recent-operations">
      <button type="button" className="recent-ops__header" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        Recent Operations ({ops.length})
      </button>
      {expanded && (
        <ul className="recent-ops__list">
          {ops.map((op) => (
            <li key={op.id} className="recent-ops__item">
              <span className="recent-ops__label" title={new Date(op.time).toLocaleString()}>
                {op.label}
              </span>
              {op.undone ? (
                <span className="recent-ops__done">Undone</span>
              ) : (
                <button type="button" className="app-shell__link" onClick={() => void undo(op, false)}>
                  Undo
                </button>
              )}
              {confirm?.op.id === op.id && (
                <div className="recent-ops__confirm" role="alert">
                  <span>Changed since this operation:</span>
                  {confirm.changed.map((p) => (
                    <button key={p} type="button" className="app-shell__link" onClick={() => onShowHistory(p)}>
                      {p}
                    </button>
                  ))}
                  <span className="recent-ops__actions">
                    <button type="button" className="app-shell__link" onClick={() => void undo(op, true)}>
                      Undo anyway
                    </button>
                    <button type="button" className="app-shell__link" onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="app-shell__notice" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </section>
  );
}

/** Reattach History (VISION Clarification 6, "Workspace identity"): offered when a new folder opens and a registered one is gone. */
export function ReattachPrompt({ workspaceId }: { workspaceId: string }) {
  const [candidates, setCandidates] = useState<ReattachCandidate[]>([]);

  useEffect(() => {
    let live = true;
    void api.invoke('access:listReattachCandidates').then((list) => live && setCandidates(list));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  if (candidates.length === 0) return null;
  return (
    <div className="reattach" role="alert" data-testid="reattach-prompt">
      <span>New folder. If it was moved or renamed, reattach its history:</span>
      {candidates.map((c) => (
        <button key={c.workspaceId} type="button" className="app-shell__link" onClick={() => void api.invoke('access:reattach', c.workspaceId)}>
          {`Reattach ${c.label} (last opened ${new Date(c.lastOpenedMs).toLocaleDateString()})`}
        </button>
      ))}
      <button type="button" className="app-shell__link" onClick={() => setCandidates([])}>
        Not now
      </button>
    </div>
  );
}
