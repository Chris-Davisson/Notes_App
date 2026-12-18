import { useEffect, useRef, useState } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import type { LiveWebViewProps } from '../../contracts/views';
import {
  WEB_FRAME_SANDBOX,
  type WebAccessScope,
  type WebAppPermissions,
  type WebAppState,
  type WebBridgeRequest,
  type WebMount,
} from '../../contracts/web-sandbox';
import { behavior } from '../../shared/config';
import { toWsPath } from '../../shared/workspace-path';
import { api } from '../ipc';
import { createOverlaySync, type OverlaySync } from './overlay';
import './web-view.css';

const DEFAULT_STATE: WebAppState = {
  read: 'none',
  write: 'none',
  origins: [],
  hasGrant: false,
  paused: false,
};

const SDK_EXAMPLE = `// Available inside any workspace .html page via window.notes:
const files = await window.notes.listFiles();
const md = await window.notes.readText('Notes.md');
await window.notes.writeJson('dashboard-state.json', { updated: Date.now() });
const res = await window.notes.fetch('https://api.open-meteo.com/v1/forecast?latitude=37.77&longitude=-122.42&current_weather=true');
const weather = res.json();
window.notes.onFilesChanged((paths) => console.log('Changed:', paths));`;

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

function originHost(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

/**
 * Block: web-view (renderer). Live Web: the page in a sandboxed frame on its
 * own token (Phase 5 decisions 1, 5, 6), with opt-in per-file capabilities
 * (`window.notes` SDK) enforced strictly in main.
 */
export function LiveWebView({ path, buffers, autoFocus, card = false, onOpenFile, onReady }: LiveWebViewProps) {
  const [mount, setMount] = useState<WebMount | null>(null);
  const [perms, setPerms] = useState<WebAppState>(DEFAULT_STATE);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [originDraft, setOriginDraft] = useState('');
  const [permError, setPermError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedSdk, setCopiedSdk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const openFileRef = useRef(onOpenFile);
  openFileRef.current = onOpenFile;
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
    setPermError(null);
    api.invoke('web:mount', path).then(
      (m) => {
        if (!live) {
          void api.invoke('web:unmount', m.token);
          return;
        }
        token = m.token;
        removeScope = overlaySync(buffers).add(path);
        setPerms(m.permissions ?? DEFAULT_STATE);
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
    const off = api.on('web:permissionsChanged', (changedPath, nextState) => {
      if (changedPath.toLowerCase() === path.toLowerCase()) setPerms(nextState);
    });
    return off;
  }, [path]);

  // Hot-reload on loaded-file or permission changes.
  useEffect(() => {
    if (!mount) return;
    let pending = false;
    const reload = () => {
      pending = false;
      if (frame.current) frame.current.src = mount.url;
    };
    const offChanged = api.on('web:changed', (tokens) => {
      if (!tokens.includes(mount.token)) return;
      if (document.visibilityState === 'visible') reload();
      else pending = true;
    });
    const onVisible = () => pending && document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      offChanged();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [mount]);

  // Bridge `window.notes` postMessage calls from this iframe strictly to main.
  useEffect(() => {
    if (!mount?.bridgeId) return;
    const bridgeId = mount.bridgeId;
    const token = mount.token;

    const reply = (id: unknown, payload: { ok: boolean; data?: unknown; error?: string }) => {
      frame.current?.contentWindow?.postMessage({ __notesWebReply: bridgeId, id, ...payload }, '*');
    };

    const onMessage = (ev: MessageEvent) => {
      if (!frame.current || ev.source !== frame.current.contentWindow) return;
      const msg = ev.data as { __notesWebBridge?: unknown; id?: unknown; request?: WebBridgeRequest } | null;
      if (!msg || msg.__notesWebBridge !== bridgeId || !msg.request) return;

      const { id, request } = msg;
      // Refuse to silently clobber unsaved edits in an open tab.
      if (request.action === 'writeText' && typeof request.path === 'string') {
        try {
          const target = toWsPath(request.path.trim().replace(/^\/+/, ''));
          if (target && buffers.hasUnsaved(target)) {
            reply(id, {
              ok: false,
              error: `Cannot overwrite "${target}" while it has unsaved edits in an open tab. Save or revert it first.`,
            });
            return;
          }
        } catch {
          // Main will validate and return a clear error.
        }
      }

      void api
        .invoke('web:bridge', token, request)
        .then((res) => {
          if (request.action === 'resolveOpen' && res.ok && typeof res.data === 'string') {
            openFileRef.current?.(res.data as WsPath);
          }
          reply(id, res);
        })
        .catch((err: unknown) => {
          reply(id, { ok: false, error: err instanceof Error ? err.message : String(err) });
        });
    };

    const offFiles = api.on('web:workspaceFilesChanged', (updates) => {
      const hit = updates.find((u) => u.token === token);
      if (hit && hit.paths.length > 0) {
        frame.current?.contentWindow?.postMessage(
          { __notesWebEvent: bridgeId, type: 'filesChanged', paths: hit.paths },
          '*',
        );
      }
    });

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      offFiles();
    };
  }, [mount, buffers]);

  const savePermissions = async (next: WebAppPermissions) => {
    setBusy(true);
    setPermError(null);
    try {
      const saved = await api.invoke('web:setPermissions', path, next);
      setPerms(saved);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const addOrigin = async () => {
    const candidate = originDraft.trim();
    if (!candidate) return;
    setBusy(true);
    setPermError(null);
    try {
      const saved = await api.invoke('web:setPermissions', path, {
        read: perms.read,
        write: perms.write,
        origins: [...perms.origins, candidate],
      });
      setPerms(saved);
      setOriginDraft('');
    } catch (err) {
      setPermError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeOrigin = (origin: string) =>
    void savePermissions({
      read: perms.read,
      write: perms.write,
      origins: perms.origins.filter((o) => o !== origin),
    });

  const reapprove = async () => {
    setBusy(true);
    setPermError(null);
    try {
      const saved = await api.invoke('web:reapprove', path);
      setPerms(saved);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setPermError(null);
    try {
      const saved = await api.invoke('web:revokePermissions', path);
      setPerms(saved);
    } catch (err) {
      setPermError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="view-message">
        <span>Can't show this page: {error}</span>
      </div>
    );
  }

  return (
    <div className={`web-view${card ? ' web-view--card' : ''}`}>
      {!card && (
        <div className="web-view__chrome">
          <div className="web-view__bar" data-testid="web-permissions-bar">
            <div className="web-view__status">
              {perms.paused ? (
                <>
                  <span className="web-view__pill web-view__pill--warn" data-testid="web-paused-banner">
                    Permissions paused — file changed outside Notes App
                  </span>
                  <button
                    type="button"
                    className="web-view__btn web-view__btn--primary"
                    data-testid="web-reapprove"
                    disabled={busy}
                    onClick={() => void reapprove()}
                  >
                    Re-approve
                  </button>
                  <button
                    type="button"
                    className="web-view__btn"
                    data-testid="web-revoke"
                    disabled={busy}
                    onClick={() => void revoke()}
                  >
                    Revoke
                  </button>
                </>
              ) : perms.hasGrant ? (
                <>
                  {perms.read !== 'none' && (
                    <span className="web-view__pill web-view__pill--active">
                      {perms.read === 'workspace' ? 'Read: Workspace' : 'Read: Folder'}
                    </span>
                  )}
                  {perms.write !== 'none' && (
                    <span className="web-view__pill web-view__pill--active">
                      {perms.write === 'workspace' ? 'Write: Workspace' : 'Write: Folder'}
                    </span>
                  )}
                  {perms.origins.length > 0 && (
                    <span className="web-view__pill web-view__pill--active">
                      {perms.origins.length === 1
                        ? `Net: ${originHost(perms.origins[0]!)}`
                        : `Net: ${perms.origins.length} origins`}
                    </span>
                  )}
                </>
              ) : (
                <span className="web-view__pill">Sandboxed · offline</span>
              )}
            </div>

            <button
              type="button"
              className={`web-view__btn${drawerOpen ? ' is-open' : ''}`}
              data-testid="web-permissions-btn"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((o) => !o)}
            >
              Permissions
            </button>
          </div>

          {drawerOpen && (
            <div className="web-view__drawer" data-testid="web-permissions-panel">
              <p className="web-view__note">
                This page always runs inside a sandboxed iframe. Grant narrow capabilities below to unlock the <code>window.notes</code> bridge for this file only (saved in app data, never in your workspace).
              </p>

              <div className="web-view__grid">
                <label className="web-view__field">
                  <span>Read workspace files</span>
                  <select
                    data-testid="web-perm-read"
                    value={perms.read}
                    disabled={busy}
                    onChange={(e) =>
                      void savePermissions({
                        read: e.target.value as WebAccessScope,
                        write: perms.write,
                        origins: perms.origins,
                      })
                    }
                  >
                    <option value="none">Off (sandboxed)</option>
                    <option value="folder">This folder only</option>
                    <option value="workspace">Entire workspace</option>
                  </select>
                </label>

                <label className="web-view__field">
                  <span>Write workspace files</span>
                  <select
                    data-testid="web-perm-write"
                    value={perms.write}
                    disabled={busy}
                    onChange={(e) =>
                      void savePermissions({
                        read: perms.read,
                        write: e.target.value as WebAccessScope,
                        origins: perms.origins,
                      })
                    }
                  >
                    <option value="none">Off</option>
                    <option value="folder">This folder only</option>
                    <option value="workspace">Entire workspace</option>
                  </select>
                </label>
              </div>
              <p className="web-view__hint">
                Writes go through History and refuse to overwrite open unsaved tabs or code/HTML files (<code>.html</code>, <code>.js</code>, <code>.ts</code>).
              </p>

              <div className="web-view__origins">
                <span className="web-view__label">Allowed API origins (proxied via main, no CORS limits)</span>
                {perms.origins.length > 0 && (
                  <div className="web-view__chips">
                    {perms.origins.map((origin) => (
                      <span key={origin} className="web-view__chip">
                        <code>{origin}</code>
                        <button
                          type="button"
                          aria-label={`Remove ${origin}`}
                          disabled={busy}
                          onClick={() => removeOrigin(origin)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="web-view__origin-form">
                  <input
                    type="text"
                    data-testid="web-origin-input"
                    value={originDraft}
                    placeholder="https://api.open-meteo.com or http://127.0.0.1:11434"
                    onChange={(e) => setOriginDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void addOrigin();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="web-view__btn"
                    data-testid="web-origin-add"
                    disabled={busy || !originDraft.trim()}
                    onClick={() => void addOrigin()}
                  >
                    Add origin
                  </button>
                </div>
              </div>

              {permError && (
                <p className="web-view__error" role="alert" data-testid="web-perm-error">
                  {permError}
                </p>
              )}

              <div className="web-view__footer">
                <details className="web-view__sdk">
                  <summary>Dashboard SDK (window.notes)</summary>
                  <pre>{SDK_EXAMPLE}</pre>
                  <button
                    type="button"
                    className="web-view__btn"
                    onClick={() => {
                      void api.invoke('bundle:copy', SDK_EXAMPLE).then(() => setCopiedSdk(true));
                    }}
                  >
                    {copiedSdk ? 'Copied example' : 'Copy SDK example'}
                  </button>
                </details>
                {perms.hasGrant && (
                  <button
                    type="button"
                    className="web-view__btn web-view__btn--danger"
                    data-testid="web-revoke-all"
                    disabled={busy}
                    onClick={() => void revoke()}
                  >
                    Revoke all
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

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
