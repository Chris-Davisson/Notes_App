import { useState } from 'react';
import type { SyncAction } from '../../contracts/sync';
import { behavior } from '../../shared/config';
import type { BufferStore } from '../../contracts/buffer-store';
import { syncAction, syncSummary, useSyncStatus } from '../sync';
import { CloneWorkspace } from './CloneWorkspace';

export function SyncSettings({ sessionId, buffers }: { sessionId: string; buffers: BufferStore }) {
  const status = useSyncStatus(sessionId);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  async function act(action: SyncAction) {
    setPending(true);
    setMessage('');
    try {
      const next = await syncAction(sessionId, action, buffers);
      if (action.kind === 'now' && !next.error && next.mode !== 'host') setMessage(syncSummary(next));
      if (next.mode === 'pair') setCode('');
      if (action.kind === 'copyCode' && !next.error) setMessage('Pairing code copied. Paste it on your other computer.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  }

  if (!status) return <p role="status">{message || 'Checking sync…'}</p>;
  const { mode, addresses, destination, last, changes, error } = status;
  const busy = pending || status.busy;
  const selected = addresses.includes(address) ? address : addresses[0];
  const host = mode === 'host';
  return (
    <section className="settings__section settings__sync" aria-labelledby="sync-heading">
      <div className="settings__banner-head">
        <h2 className="settings__heading" id="sync-heading">Workspace sync</h2>
        <span className="settings__pill">{busy ? 'Working…' : error ? 'Needs attention' : mode === 'off' ? 'Off' : host ? 'Hosting' : mode === 'cloud' ? 'Cloud folder' : 'Paired'}</span>
      </div>
      {mode === 'off' && <p className="settings__note">Work locally between syncs. Create a shared copy on your first computer, then clone it on another. After setup, use Sync now when you want to exchange changes.</p>}
      {error && <p role="alert" className="settings__sync-error">{error}</p>}
      {message && <p role="status">{message}</p>}
      {mode === 'off' ? <>
        <div className="settings__sync-card">
          <h3 className="settings__heading">Local network</h3>
          <p className="settings__note">Host this folder on your main computer. On the other computer, press Sync now while both workspaces are open on the same network.</p>
          {addresses.length > 1 && <label className="settings__row">
            <span>Host address</span>
            <select value={selected} onChange={e => setAddress(e.target.value)}>
              {addresses.map(ip => <option key={ip}>{ip}</option>)}
            </select>
          </label>}
          {selected ? <div className="settings__actions">
            <button className="settings__btn settings__btn--primary" disabled={busy} onClick={() => act({ kind: 'host', address: selected })}>Make this the main computer</button>
          </div> : <p className="settings__note">Connect to a private IPv4 network to host. Reopen this tab to refresh.</p>}
        </div>
        <div className="settings__sync-card">
          <h3 className="settings__heading">Cloud folder</h3>
          <p className="settings__note">Choose a location in iCloud Drive, Dropbox, OneDrive or Google Drive. Keep the copy downloaded on each computer. Your installed cloud app handles uploads.</p>
          <p className="settings__note">Create a copy inside the location you pick. Sync before leaving one computer, then again on the next after the cloud app finishes downloading.</p>
          <div className="settings__actions">
            <button className="settings__btn settings__btn--primary" disabled={busy} onClick={() => act({ kind: 'createCloud' })}>Create cloud copy…</button>
          </div>
        </div>
        <CloneWorkspace sessionId={sessionId} />
        <details>
          <summary>Advanced · Link this existing workspace</summary>
          <p className="settings__note">Linking merges files from this entire workspace with the other copy now.</p>
          <button className="settings__btn" disabled={busy} onClick={() => act({ kind: 'joinCloud' })}>Link to cloud copy…</button>
          <div className="settings__row">
            <input aria-label="Link pairing code" type="password" placeholder="Paste pairing code" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} />
            <button className="settings__btn" disabled={busy || !code.trim()} onClick={() => act({ kind: 'pair', code })}>Link to main computer</button>
          </div>
        </details>
      </> : <div className="settings__sync-card">
        <h3 className="settings__heading">{host ? 'Main computer' : mode === 'pair' ? 'Paired with' : 'Cloud copy'}</h3>
        <code>{destination}</code>
        <p className="settings__note">{host
          ? 'Copy the code into Settings → Sync on each trusted computer. Anyone with the code on this network can read, edit and delete synced files. Disconnect to revoke all codes.'
          : `Only Sync now exchanges saved changes. ${mode === 'cloud' ? 'The time below reflects the local cloud folder. Check upload progress in your cloud app.' : 'Keep the main workspace open to exchange changes.'}`}</p>
        {last && <p>{host ? 'Last contact' : 'Last synced'} · {new Date(last).toLocaleString()}</p>}
        {changes && <p>Last sync · {changes.pushed} sent · {changes.pulled} received</p>}
        {!!changes?.conflicts.length && <details open>
          <summary>Review simultaneous changes ({changes.conflicts.length})</summary>
          <ul>{changes.conflicts.map(path => <li key={path}>{path}</li>)}</ul>
        </details>}
        <div className="settings__actions">
          {host && !error ? <button className="settings__btn settings__btn--primary" disabled={busy} onClick={() => act({ kind: 'copyCode' })}>Copy pairing code</button>
            : <button className="settings__btn settings__btn--primary" disabled={busy} onClick={() => act({ kind: 'now' })}>{host ? 'Retry hosting' : 'Sync now'}</button>}
          <button className="settings__btn" disabled={pending && !status.busy} onClick={() => act({ kind: 'disconnect' })}>Disconnect</button>
        </div>
        <p className="settings__note">Disconnecting keeps your files on both sides.</p>
      </div>}
      <h3 className="settings__subheading">What travels</h3>
      <p className="settings__note">Saved files and deletions go both ways. Hidden paths, links, ignored folders, drafts, settings and History stay local. Files over {behavior('syncFileLimitBytes') / 1048576} MiB pause sync.</p>
      <p className="settings__note">If both sides edit a file, the local edit gets a conflict copy beside the original. An edit takes priority over a simultaneous deletion.</p>
    </section>
  );
}
