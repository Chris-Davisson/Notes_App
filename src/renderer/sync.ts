import { useEffect, useState } from 'react';
import type { SyncAction, SyncDirection, SyncStatus } from '../contracts/sync';
import type { BufferStore } from '../contracts/buffer-store';
import { api } from './ipc';

export const transfers = [
  { kind: 'pull', label: 'Pull from main' },
  { kind: 'push', label: 'Push to main' },
  { kind: 'now', label: 'Sync both ways' },
] as const;

export function isTransfer(action: SyncAction): action is { kind: SyncDirection } {
  return transfers.some(item => item.kind === action.kind);
}

export function useSyncStatus(sessionId: string) {
  const [status, setStatus] = useState<SyncStatus>();
  useEffect(() => {
    let initial = true;
    const off = api.on('sync:changed', (id, update) => {
      if (id !== sessionId) return;
      initial = false;
      setStatus(update);
    });
    void api.invoke('sync:status', sessionId).then(current => {
      if (initial) setStatus(current);
    }).catch(() => {
      if (initial) setStatus({ mode: 'off', busy: false, addresses: [], error: 'Could not read sync settings.' });
    });
    return () => { initial = false; off(); };
  }, [sessionId]);
  return status;
}

export async function syncAction(sessionId: string, action: SyncAction, buffers: BufferStore) {
  if (isTransfer(action) || ['pair', 'createCloud', 'joinCloud'].includes(action.kind)) {
    if (buffers.isAutoSave()) await buffers.flushAll();
    if (buffers.unsavedPaths().length) throw new Error('Save or resolve pending edits before syncing.');
  }
  return api.invoke('sync:action', sessionId, action);
}

export function syncSummary(status: SyncStatus) {
  const { changes, error, direction } = status;
  if (error) return error;
  if (changes && (direction === 'pull' || direction === 'push')) {
    const count = direction === 'pull' ? changes.pulled : changes.pushed;
    const summary = direction === 'pull' ? (count ? `Pulled ${count} from main` : 'Nothing to pull')
      : (count ? `Pushed ${count} to main` : 'Nothing to push');
    return summary + (changes.conflicts.length ? ` · ${changes.conflicts.length} ${changes.conflicts.length === 1 ? 'conflict' : 'conflicts'} skipped. Review in Settings → Sync.` : '.');
  }
  if (!changes || !(changes.pushed || changes.pulled || changes.conflicts.length)) return 'Already up to date.';
  return `Synced · ${changes.pushed} sent · ${changes.pulled} received` +
    (changes.conflicts.length ? ' · Review simultaneous edits in Settings → Sync.' : '');
}
