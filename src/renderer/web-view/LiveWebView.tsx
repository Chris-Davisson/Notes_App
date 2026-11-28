import { useEffect, useRef, useState } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { LiveWebViewProps } from '../../contracts/views';
import { WEB_FRAME_SANDBOX, type WebMount } from '../../contracts/web-sandbox';
import { behavior } from '../../shared/config';
import { api } from '../ipc';
import { createOverlaySync, type OverlaySync } from './overlay';
import './web-view.css';

/** One overlay sync per buffer store, shared by every mounted page. */
const syncs = new WeakMap<BufferStore, OverlaySync>();
function overlaySync(buffers: BufferStore): OverlaySync {
  let sync = syncs.get(buffers);
  if (!sync) {
    sync = createOverlaySync({ buffers, send: (path, text) => api.send('web:overlay', path, text), debounceMs: behavior('webReloadDebounceMs') });
    syncs.set(buffers, sync);
  }
  return sync;
}

/**
 * Block: web-view (renderer). Live Web: the page in a sandboxed frame on its
 * own token (Phase 5 decisions 1, 5, 6). A change to a file the page loaded
 * reloads it while the window is visible; a hidden window reloads when shown.
 */
export function LiveWebView({ path, buffers, autoFocus, onReady }: LiveWebViewProps) {
  const [mount, setMount] = useState<WebMount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const signalled = useRef(false);
  const signal = () => {
    if (signalled.current) return;
    signalled.current = true;
    ready.current();
  };

  useEffect(() => {
    let live = true;
    let token: string | null = null;
    let removeScope = () => {};
    setMount(null);
    setError(null);
    api.invoke('web:mount', path).then(
      (m) => {
        if (!live) {
          void api.invoke('web:unmount', m.token);
          return;
        }
        token = m.token;
        removeScope = overlaySync(buffers).add(path);
        setMount(m);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
      removeScope();
      if (token) void api.invoke('web:unmount', token);
    };
  }, [path, buffers]);

  useEffect(() => {
    if (error) signal();
  });

  useEffect(() => {
    if (!mount) return;
    let pending = false;
    const reload = () => {
      pending = false;
      if (frame.current) frame.current.src = mount.url;
    };
    const off = api.on('web:changed', (tokens) => {
      if (!tokens.includes(mount.token)) return;
      if (document.visibilityState === 'visible') reload();
      else pending = true;
    });
    const onVisible = () => pending && document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [mount]);

  if (error) {
    return (
      <div className="view-message">
        <span>Can't show this page: {error}</span>
      </div>
    );
  }
  return (
    <div className="web-view">
      {mount && (
        <iframe
          ref={frame}
          className="web-view__frame"
          data-testid="web-frame"
          data-token={mount.token}
          sandbox={WEB_FRAME_SANDBOX}
          src={mount.url}
          title={path}
          onLoad={() => {
            if (autoFocus && !signalled.current) frame.current?.focus();
            signal();
          }}
        />
      )}
    </div>
  );
}
