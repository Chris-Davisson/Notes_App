import { useEffect, useState } from 'react';
import type { SyncAction, SyncStatus } from '../contracts/sync';
import type { BufferStore } from '../contracts/buffer-store';
import { api } from './ipc';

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
  if (['now', 'pair', 'createCloud', 'joinCloud'].includes(action.kind)) {
    if (buffers.isAutoSave()) await buffers.flushAll();
    if (buffers.unsavedPaths().length) throw new Error('Save or resolve pending edits before syncing.');
  }
  return api.invoke('sync:action', sessionId, action);
}

export function syncSummary(status: SyncStatus) {
  const { changes, error } = status;
  if (error) return error;
  if (!changes || !(changes.pushed || changes.pulled || changes.conflicts.length)) return 'Already up to date.';
  return `Synced · ${changes.pushed} sent · ${changes.pulled} received` +
    (changes.conflicts.length ? ' · Review simultaneous edits in Settings → Sync.' : '');
}
