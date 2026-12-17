import { useState } from 'react';
import type { CloneSource } from '../../contracts/sync';
import { api } from '../ipc';
import './theme-engine.css';

export function CloneWorkspace({ sessionId }: { sessionId: string | null }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function clone(source: CloneSource) {
    setBusy(true);
    setError('');
    try {
      await api.invoke('sync:clone', sessionId, source);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return <div className="settings__sync-card">
    <h3 className="settings__heading">Clone a workspace</h3>
    <p className="settings__note">Choose a destination such as Documents. The copy opens in a new subfolder. Other files in Documents stay separate.</p>
    <div className="settings__actions">
      <button className="settings__btn" disabled={busy} onClick={() => clone({ kind: 'cloud' })}>Clone from cloud folder…</button>
    </div>
    <form className="settings__row" onSubmit={e => { e.preventDefault(); void clone({ kind: 'network', code }); }}>
      <input aria-label="Pairing code" type="password" placeholder="Paste pairing code" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} />
      <button className="settings__btn" disabled={busy || !code.trim()}>Clone from network…</button>
    </form>
    {busy && <p role="status">Preparing local copy…</p>}
    {error && <p role="alert" className="settings__sync-error">{error}</p>}
  </div>;
}
