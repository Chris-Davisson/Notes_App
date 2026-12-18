import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import type { NearbyItem, NearbyStatus } from '../../contracts/sync';
import { api } from '../ipc';
import { Icon } from '../styles/Icon';
import './task-prompt.css';

interface Props {
  sessionId: string | null;
  file?: WsPath | null;
  buffers?: BufferStore;
  /** Hidden by the interface preset: no row unless Nearby is on, so it is never on unseen. */
  hideUnlessOn?: boolean;
}

export function Nearby({ sessionId, file, buffers, hideUnlessOn = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<NearbyStatus>();
  const [selected, setSelected] = useState('');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const device = status?.devices.find(peer => peer.id === selected) ?? (status?.devices.length === 1 ? status.devices[0] : undefined);

  useEffect(() => {
    const off = api.on('nearby:changed', setStatus);
    void api.invoke('nearby:status').then(setStatus).catch(() => setMessage('Could not check Nearby.'));
    return off;
  }, []);

  async function discover(enable: boolean) {
    setBusy(true);
    setMessage('');
    try {
      setStatus(await api.invoke('nearby:discover', enable));
    } catch (error) {
      setMessage(String(error));
    } finally { setBusy(false); }
  }

  async function send(item: NearbyItem) {
    if (!device) return;
    setBusy(true);
    setMessage('Waiting for approval…');
    try {
      if (item.kind === 'file' && buffers) {
        if (buffers.isAutoSave()) await buffers.save(item.path);
        if (buffers.hasUnsaved(item.path)) throw new Error('Save or resolve edits before sending this file.');
      }
      const sent = await api.invoke('nearby:send', sessionId, device.id, item);
      setMessage(sent ? `Sent to ${device.name}.` : 'Canceled.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  }

  // Hidden by the preset: only the row hides, so turning Nearby off from the open dialog keeps the dialog.
  return <>
    {!(hideUnlessOn && !status?.enabled) && <button type="button" className={sessionId ? 'workspace-row' : 'app-shell__button'} data-testid="nearby" aria-label="Nearby"
      aria-haspopup="dialog"
      onMouseDown={e => e.preventDefault()}
      onClick={() => {
        const selection = window.getSelection()?.toString();
        if (selection && !busy) setText(selection);
        if (!busy) setMessage('');
        dialog.current?.showModal();
        if (status?.enabled && !busy) void discover(true);
      }}>
      <Icon name="nearby" /><span>Nearby</span>
      {sessionId && <><span className="workspace-count" data-empty={!status?.devices.length}>{status?.enabled ? status.devices.length : ''}</span><Icon name="down" /></>}
    </button>}
    {createPortal(<dialog className="task-prompt" ref={dialog} aria-labelledby="nearby-heading">
      <form onSubmit={e => e.preventDefault()}>
        <div className="settings__banner-head">
          <h2 id="nearby-heading">Nearby</h2>
          <button type="button" className="settings__btn" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {!status?.enabled ? <>
          <p>Send a saved file or text to another computer running Notes App on your network. Enable Nearby on both computers. Each transfer requires approval.</p>
          <button type="button" disabled={busy} className="settings__btn settings__btn--primary" onClick={() => discover(true)}>Enable Nearby</button>
        </> : <>
          <p>This computer · <strong>{status.self?.name}</strong> · <code>{status.self?.fingerprint}</code></p>
          <div className="settings__actions">
            <button type="button" className="settings__btn" disabled={busy} onClick={() => discover(true)}>Refresh</button>
            <button type="button" className="settings__btn" disabled={busy} onClick={() => discover(false)}>Turn off Nearby</button>
          </div>
          {status.devices.length === 0 ? <p>No other computers found. Open Notes App on the same private network and turn on Nearby.</p> :
            <label>Send to
              <select disabled={busy} value={device?.id ?? ''} onChange={e => setSelected(e.target.value)}>
                <option disabled value="">Choose a computer</option>
                {status.devices.map(peer => <option key={peer.id} value={peer.id}>{peer.name} · {peer.fingerprint}</option>)}
              </select>
            </label>}
          {file && <>
            <p>Open file · <strong>{file}</strong></p>
            <button type="button" className="settings__btn" disabled={busy || !device} onClick={() => send({ kind: 'file', path: file })}>Send file</button>
          </>}
          <label>Text
            <textarea rows={4} value={text} placeholder="Select text before opening Nearby, or paste it here" onChange={e => setText(e.target.value)} />
          </label>
          <button type="button" className="settings__btn settings__btn--primary" disabled={busy || !device || !text.trim()} onClick={() => send({ kind: 'text', text })}>Send text</button>
          <small>Files and text are sent once. Receiving a file lets you choose a new filename. Accepted text goes to your clipboard.</small>
        </>}
        {status?.error && <p role="alert">{status.error}</p>}
        {message && <p role="status">{message}</p>}
      </form>
    </dialog>, document.body)}
  </>;
}
