import { useEffect, useState } from 'react';
import type { WatcherState } from '../../contracts/watcher';
import { api } from '../ipc';

/**
 * Says so when the file watcher gave up restarting: changes made outside the
 * app stop showing until Retry. Brief restarts stay quiet; after a Retry the
 * notice stays up until updates are live again.
 */
export function LiveUpdatesNotice({ sessionId }: { sessionId: string }) {
  const [state, setState] = useState<WatcherState>('starting');
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    let heard = false;
    const off = api.on('watcher:state', (next) => {
      heard = true;
      setState(next);
    });
    void api.invoke('watcher:state').then((next) => {
      if (!heard) setState(next);
    }).catch(() => {});
    return off;
  }, [sessionId]);
  useEffect(() => {
    if (state === 'live' || state === 'failed') setRetrying(false);
  }, [state]);
  if (state !== 'failed' && !retrying) return null;
  return (
    <div className="recovery-notice is-error" role="alert" data-testid="watcher-failed">
      {retrying
        ? <span>Restarting live updates…</span>
        : <span>Live updates stopped: changes made outside Notes App will not show until they restart. Saving still works.</span>}
      {!retrying && <button type="button" className="app-shell__link" onClick={() => {
        setRetrying(true);
        void api.invoke('watcher:retry').catch(() => setRetrying(false));
      }}>Retry</button>}
    </div>
  );
}
