import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AUTO_UPDATE_LINKS_KEY } from '../../contracts/app';
import { behavior } from '../../shared/config';
import { api } from '../ipc';
import { ThemeContext } from './context';
import './theme-engine.css';

const SCALE_STEP = 0.05;
const noSubscribe = () => () => {};

/**
 * The Settings tab (Phase 3 decision 5): theme, typography, and the
 * workspace's Always update links switch. Theme and typography are app-wide.
 */
export function SettingsView({ workspaceId }: { workspaceId: string }) {
  const engine = useContext(ThemeContext);
  const subscribe = engine?.subscribe ?? noSubscribe;
  const settings = useSyncExternalStore(subscribe, () => engine?.settings() ?? null);
  const themes = useSyncExternalStore(subscribe, () => engine?.themes() ?? null);
  const [links, setLinks] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void api.invoke('appState:get', workspaceId, AUTO_UPDATE_LINKS_KEY).then((v) => live && setLinks(v === true));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  if (!engine || !settings || !themes) return null;
  const [min, max] = behavior('fontScaleRange');
  const t = settings.typography;

  return (
    <div className="settings" data-testid="settings-view">
      <section className="settings__section">
        <h2 className="settings__heading">Theme</h2>
        <label className="settings__row">
          <span>Theme</span>
          <select data-testid="settings-theme" value={settings.theme} onChange={(e) => void engine.set({ theme: e.target.value })}>
            {themes.presets.map((p) => (
              <option key={p} value={p}>
                {p[0]!.toUpperCase() + p.slice(1)}
              </option>
            ))}
            {themes.customs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="settings__note">
          Custom themes are JSON files in <code>{themes.folder}</code>: a <code>name</code>, a <code>base</code> preset, and <code>tokens</code> overriding entries of <code>config/tokens.json</code>.{' '}
          <button type="button" className="settings__link" onClick={() => void engine.reloadThemes()}>
            Reload themes
          </button>
        </div>
      </section>
      <section className="settings__section">
        <h2 className="settings__heading">Typography</h2>
        <FontField label="Interface font" value={t.uiFont} onCommit={(uiFont) => void engine.set({ typography: { ...t, uiFont } })} />
        <FontField label="Monospace font" value={t.monoFont} onCommit={(monoFont) => void engine.set({ typography: { ...t, monoFont } })} />
        <label className="settings__row">
          <span>Text size</span>
          <input type="range" data-testid="settings-scale" min={min} max={max} step={SCALE_STEP} value={t.scale} onChange={(e) => void engine.set({ typography: { ...t, scale: Number(e.target.value) } })} />
          <span className="settings__value">{`${Math.round(t.scale * 100)}%`}</span>
        </label>
      </section>
      <section className="settings__section">
        <h2 className="settings__heading">This workspace</h2>
        <label className="settings__row">
          <input
            type="checkbox"
            checked={links === true}
            disabled={links === null}
            onChange={(e) => {
              setLinks(e.target.checked);
              void api.invoke('appState:set', workspaceId, AUTO_UPDATE_LINKS_KEY, e.target.checked);
            }}
          />
          <span>Update links when a file is renamed or moved, without asking</span>
        </label>
      </section>
    </div>
  );
}

/** A font list, saved when it loses focus or on Enter; empty keeps the theme's. */
function FontField({ label, value, onCommit }: { label: string; value: string | null; onCommit(v: string | null): void }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  const commit = () => (draft.trim() || null) !== value && onCommit(draft.trim() || null);
  return (
    <label className="settings__row">
      <span>{label}</span>
      <input type="text" value={draft} placeholder="Theme default" onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}
