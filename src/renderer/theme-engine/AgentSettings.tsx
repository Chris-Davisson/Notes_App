import { useEffect, useState } from 'react';
import type { AgentClient, AgentMode } from '../../contracts/agent-support';
import { AGENT_GUIDE } from '../../shared/agent-guide';
import { api } from '../ipc';

export function AgentSettings({ sessionId, refresh }: { sessionId: string; refresh?(): Promise<void> }) {
  const [status, setStatus] = useState<AgentMode | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const off = api.on('agents:changed', (id, update) => {
      if (id === sessionId) setStatus(update);
    });
    void api.invoke('agents:status', sessionId).then((s) => {
      if (live) setStatus(s);
    }).catch(() => setMessage('Could not check MCP access.'));
    return () => { live = false; off(); };
  }, [sessionId]);

  async function action(run: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    try {
      setMessage(await run());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const install = () => action(async () => {
    const result = await api.invoke('agents:guide', sessionId);
    if (!result.ok) return result.reason === 'exists'
      ? 'AGENTS.md already exists. Copy the guide to merge it with your instructions.'
      : 'Could not create AGENTS.md. Check folder permissions.';
    await refresh?.();
    return 'Created AGENTS.md. Start a new agent session in this folder.';
  });
  const copyGuide = () => action(async () => {
    await api.invoke('bundle:copy', AGENT_GUIDE);
    return 'Guide copied. Paste it into your existing instructions.';
  });
  const copyConfig = (client: AgentClient) => action(async () => {
    await api.invoke('agents:copyConfig', sessionId, client);
    return client === 'codex' ? 'Copied TOML for Codex config.toml.' : 'Copied JSON for Claude Code .mcp.json. Keep these paths local.';
  });
  const access = (mode: AgentMode) => action(async () => {
    setStatus(await api.invoke('agents:mode', sessionId, mode));
    return mode === 'off' ? 'MCP disconnected.' : '';
  });
  const enabled = status !== null && status !== 'off';

  return (
    <section className="settings__section" aria-labelledby="agent-heading">
      <div className="settings__banner-head">
        <h2 className="settings__heading" id="agent-heading">AI agents</h2>
        {enabled && <span className="settings__pill">{status === 'edit' ? 'Read + edit' : status === 'create' ? 'Read + create Pages' : 'Read only'}</span>}
      </div>
      <p className="settings__note">Add a guide to this folder so agents can recognize Notes App and work with Pages, Canvas and Kanban. Existing instructions stay intact. If you use CLAUDE.md, copy the guide into it or import @AGENTS.md.</p>
      <details className="settings__guide">
        <summary>Preview workspace guide</summary>
        <pre>{AGENT_GUIDE}</pre>
      </details>
      <div className="settings__actions">
        <button className="settings__btn" disabled={busy} onClick={install}>Create AGENTS.md</button>
        <button className="settings__btn" disabled={busy} onClick={copyGuide}>Copy guide</button>
      </div>
      <label className="settings__row">
        <input type="checkbox" checked={enabled} disabled={busy || !status}
          onChange={(e) => void access(e.target.checked ? 'read' : 'off')} />
        <span>Enable local MCP for this workspace session</span>
      </label>
      <p className="settings__note">Local clients running as you can see folder names, the active document path and saved Markdown, Page, Canvas and Kanban content. Drafts stay private. Sharing ends when you switch folders or quit.</p>
      {enabled && <>
        <label className="settings__row">
          <span>Agent access</span>
          <select aria-label="Agent access" value={status} disabled={busy} onChange={(e) => void access(e.target.value as AgentMode)}>
            <option value="read">Read only</option>
            <option value="create">Read + create Pages</option>
            <option value="edit">Read, create and edit</option>
          </select>
        </label>
        <p className="settings__note">Edit access lets agents save notes, wiki indexes, Pages and canvases, and add linked Kanban tasks. Changes save immediately. Resolve unsaved edits first.</p>
        <p className="settings__note">Merge the configuration into your client settings. The bridge requires Node.js on the client’s PATH.</p>
        <div className="settings__actions">
          <button className="settings__btn" disabled={busy} onClick={() => copyConfig('codex')}>Copy Codex config</button>
          <button className="settings__btn" disabled={busy} onClick={() => copyConfig('claude')}>Copy Claude Code config</button>
        </div>
      </>}
      {message && <p className="settings__note" role="status">{message}</p>}
    </section>
  );
}
