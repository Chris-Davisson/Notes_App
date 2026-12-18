import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OperationSummary } from '../../contracts/operation-stack';
import { api } from '../ipc';

export interface TreeHistory {
  undoLabel?: string;
  redoLabel?: string;
  undo(): void;
  redo(): void;
}

const isTreeChange = (op: OperationSummary) => op.kind === 'move' || op.kind === 'trash';

/** Recent Operations also allows individual, out-of-order undos. Redo the last one undone first. */
export function nextHistory(previous: { operations: OperationSummary[]; redo: string[] }, operations: OperationSummary[]) {
  const before = new Map(previous.operations.filter(isTreeChange).map(op => [op.id, op.undone]));
  const changes = operations.filter(isTreeChange);
  const undone = new Set(changes.filter(op => op.undone).map(op => op.id));
  const added = changes.some(op => !op.undone && !before.has(op.id));
  const redo = added ? [] : previous.redo.filter(id => undone.has(id));
  for (const id of undone) if (!before.get(id)) redo.push(id);
  return { operations, redo };
}

function targets({ operations, redo }: ReturnType<typeof nextHistory>) {
  return {
    undo: operations.find(op => isTreeChange(op) && !op.undone),
    redo: operations.find(op => op.id === redo.at(-1)),
  };
}

export function useTreeHistory(
  allow: (op: OperationSummary) => boolean,
  undone: (op: OperationSummary) => Promise<void>,
  redone: (op: OperationSummary) => Promise<void>,
  notice: (message: string) => void,
) {
  const current = useRef<ReturnType<typeof nextHistory>>({ operations: [], redo: [] });
  const [history, setHistory] = useState(current.current);
  const pending = useRef(Promise.resolve());
  const live = useRef(false);
  const update = useCallback((operations: OperationSummary[]) => {
    current.current = nextHistory(current.current, operations);
    setHistory(current.current);
  }, []);

  useEffect(() => {
    live.current = true;
    let initial = true;
    const off = api.on('ops:changed', list => {
      initial = false;
      update(list);
    });
    void api.invoke('ops:list').then(list => { if (initial) update(list); });
    return () => { initial = live.current = false; off(); };
  }, [update]);

  // Resolve the target when each shortcut reaches the front of the queue. A second
  // keypress during a disk write should undo the preceding change, not repeat the first.
  const run = useCallback((action: 'undo' | 'redo') => {
    pending.current = pending.current.then(async () => {
      if (!live.current) return;
      const list = await api.invoke('ops:list');
      if (!live.current) return;
      update(list);
      const target = targets(current.current)[action];
      if (!target || !allow(target)) return;
      const result = await api.invoke(action === 'undo' ? 'ops:undo' : 'ops:redo', target.id, false);
      if (!live.current) return;
      if (result.ok) await (action === 'undo' ? undone : redone)(target);
      else if (result.reason === 'changedSince') notice('Files have changed. Review the affected paths in Recent Operations.');
      else notice(`Could not ${action} ${target.label}. ${result.message ?? result.reason}`);
    }).catch(error => notice(String(error)));
  }, [allow, undone, redone, notice, update]);

  const actions = useMemo<TreeHistory>(() => {
    const { undo, redo } = targets(history);
    return { undoLabel: undo?.label, redoLabel: redo?.label, undo: () => run('undo'), redo: () => run('redo') };
  }, [history, run]);
  return { operations: history.operations, actions };
}
