import { useEffect, useState } from 'react';
import type { ReattachCandidate } from '../../contracts/access';
import type { OperationSummary } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import { Icon } from '../styles/Icon';
import { api } from '../ipc';

/** Recent Operations (VISION Clarification 8): every workspace operation with Undo and Redo, newest first. */
export function RecentOperations({
  allowAction,
  onUndone,
  onRedone,
  onShowHistory,
}: {
  allowAction(op: OperationSummary): boolean;
  onUndone(op: OperationSummary): void;
  onRedone?(op: OperationSummary): void;
  onShowHistory(path: WsPath): void;
}) {
  const [ops, setOps] = useState<OperationSummary[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<{ op: OperationSummary; action: 'undo' | 'redo'; changed: WsPath[] } | null>(null);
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

  const runAction = async (action: 'undo' | 'redo', op: OperationSummary, force: boolean) => {
    if (!allowAction(op)) return;
    setError(null);
    setConfirm(null);
    const result = await api.invoke(action === 'undo' ? 'ops:undo' : 'ops:redo', op.id, force);
    if (result.ok) {
      if (action === 'undo') onUndone(op);
      else onRedone?.(op);
    } else if (result.reason === 'changedSince') {
      setConfirm({ op, action, changed: result.changed });
    } else {
      setError(`${action === 'undo' ? 'Undo' : 'Redo'} failed: ${result.message ?? result.reason}`);
    }
  };

  if (ops.length === 0) return null;
  return (
    <section className="recent-ops" data-testid="recent-operations">
      <button type="button" className="workspace-row recent-ops__header" aria-label={`Recent Operations (${ops.length})`} title="Recent Operations" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <Icon name="history" /><span>Recent<span className="workspace-long"> Operations</span></span><span className="workspace-count">{ops.length}</span><Icon name="down" />
      </button>
      {expanded && (
        <ul className="recent-ops__list">
          {ops.map((op) => (
            <li key={op.id} className="recent-ops__item">
              <span className="recent-ops__label" title={`${op.label} · ${new Date(op.time).toLocaleString()}`}>
                {op.label}
              </span>
              {op.undone ? (
                <>
                  <span className="recent-ops__done">Undone</span>
                  <button type="button" className="app-shell__link" onClick={() => void runAction('redo', op, false)}>
                    Redo
                  </button>
                </>
              ) : (
                <button type="button" className="app-shell__link" onClick={() => void runAction('undo', op, false)}>
                  Undo
                </button>
              )}
              {confirm?.op.id === op.id && (
                <div className="recent-ops__confirm" role="alert">
                  <span>{confirm.action === 'undo' ? 'Changed since this operation:' : 'Changed since this undo:'}</span>
                  {confirm.changed.map((p) => (
                    <button key={p} type="button" className="app-shell__link" onClick={() => onShowHistory(p)}>
                      {p}
                    </button>
                  ))}
                  <span className="recent-ops__actions">
                    {op.kind !== 'addTask' && <button type="button" className="app-shell__link" onClick={() => void runAction(confirm.action, op, true)}>
                      {confirm.action === 'undo' ? 'Undo anyway' : 'Redo anyway'}
                    </button>}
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
