import { sessions } from '../scratch/session';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceInfo } from '../../contracts/access';
import type { WsPath } from '../../contracts/paths';
import type { BufferStoreHandle } from '../buffer-store';
import { api } from '../ipc';
import { pendingPageEdits } from '../whiteboard-view/page-draft';

const RECOVERY_KEY = 'drafts.awaitingReview';

async function reminders(id: string): Promise<WsPath[]> {
  const value = await api.invoke('appState:get', id, RECOVERY_KEY);
  return Array.isArray(value) ? value.filter((p): p is WsPath => typeof p === 'string') : [];
}

/** A picker can be canceled without ever touching the editor. Once confirmed,
 * drain the old store while main still owns its grant. Retire only on success. */
export function useWorkspaceExit(workspace: WorkspaceInfo | null, buffers: BufferStoreHandle | null) {
  const request = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => {
    const resume = api.on('app:resume', (id) => {
      if (request.current !== id) return;
      request.current = null;
      document.body.inert = false;
    });
    const switched = api.on('access:workspaceChanged', (next) => {
      if (workspace && next?.sessionId !== workspace.sessionId) buffers?.retire();
    });
    const flush = api.on('app:flushBeforeClose', (id, reason) => {
      request.current = id;
      document.body.inert = true;
      setError(null);
      const prepare = async () => {
        if (!buffers || !workspace) return;
        await sessions.get(workspace.sessionId)?.flush();
        const moving = pendingPageEdits(workspace.id);
        if (moving) {
          if (document.querySelector('[aria-modal="true"]')) throw new Error('Finish the page rename before leaving the workspace.');
          if (!(await moving)) throw new Error('Recover the first line of the renamed page before leaving.');
          if (id !== request.current) return;
        }
        if (!(await buffers.prepareToLeave())) {
          throw new Error('Could not save all changes or keep a recovery copy. Your workspace is still open. Check the affected files and try again.');
        }
        const pending = buffers.unsavedPaths();
        if (!pending.length || id !== request.current) return;
        if (reason === 'reattach') throw new Error('Save or resolve your pending edits before reattaching another folder’s history.');
        const previous = await reminders(workspace.id);
        await api.invoke('appState:set', workspace.id, RECOVERY_KEY, [...new Set([...previous, ...pending])]);
      };
      void prepare().then(
        () => api.send('app:flushComplete', id, true),
        (e: unknown) => {
          if (id === request.current) setError(e instanceof Error ? e.message : String(e));
          api.send('app:flushComplete', id, false);
        },
      );
    });
    return () => { flush(); resume(); switched(); };
  }, [workspace, buffers]);
  return { error, dismiss: () => setError(null) };
}

interface Props {
  workspaceId: string;
  buffers: BufferStoreHandle;
  onReview(path: WsPath): void;
  onOpen(path: WsPath): void;
  onCopy(path: WsPath): Promise<void>;
}

/** File History holds the actual text. Only the list of paths lives in app state. */
export function RecoveryNotices({ workspaceId, buffers, onReview, onOpen, onCopy }: Props) {
  const [drafts, setDrafts] = useState<WsPath[]>([]);
  const [failed, setFailed] = useState<WsPath[]>([]);
  useEffect(() => {
    let live = true;
    void reminders(workspaceId).then((paths) => { if (live) setDrafts(paths); });
    const off = buffers.subscribe('*', (event) => {
      if (event.type !== 'changed' && event.type !== 'closed') return;
      const path = event.type === 'changed' ? event.buffer.path : event.path;
      if (event.type === 'changed' && event.buffer.saveError) {
        setFailed((prev) => prev.includes(path) ? prev : [...prev, path]);
      } else {
        setFailed((prev) => prev.includes(path) ? prev.filter((p) => p !== path) : prev);
      }
    });
    return () => { live = false; off(); };
  }, [workspaceId, buffers]);

  const path = failed[0];
  const b = path && buffers.get(path);
  if (path && b?.saveError) {
    return (
      <div role="alert" className="recovery-notice is-error" data-testid="save-error">
        <span>Could not save {path}. {b.saveError}</span>
        <button type="button" className="app-shell__link" onClick={() => onOpen(path)}>Open file</button>
        {b.state !== 'conflict' && <button type="button" className="app-shell__button" onClick={() => void buffers.save(path)}>Retry</button>}
        <button type="button" className="app-shell__button" onClick={() => void onCopy(path)}>Save a copy</button>
      </div>
    );
  }
  const draft = drafts[0];
  if (!draft) return null;
  const dismiss = () => {
    const next = drafts.slice(1);
    setDrafts(next);
    void api.invoke('appState:set', workspaceId, RECOVERY_KEY, next);
  };
  return (
    <div role="status" className="recovery-notice" data-testid="draft-recovery">
      <span>History has an unsaved draft of <strong>{draft}</strong>{drafts.length > 1 ? ` and ${drafts.length - 1} more` : ''}.</span>
      <button type="button" className="app-shell__button" onClick={() => { onReview(draft); dismiss(); }}>Review draft</button>
      <button type="button" className="app-shell__link" onClick={dismiss}>Dismiss</button>
    </div>
  );
}
