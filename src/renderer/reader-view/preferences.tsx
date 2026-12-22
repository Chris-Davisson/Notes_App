import { useEffect, useState } from 'react';
import { api } from '../ipc';

const papers = {
  white: 'White', light: 'Warm white', sepia: 'Sepia', sage: 'Sage',
  mist: 'Mist', dark: 'Charcoal', midnight: 'Midnight', black: 'Black',
};
const defaults = { paper: 'auto', type: 'book', images: 'side', size: 20, spacing: 1.6, letters: 0, words: 0, width: 66, time: true };
type Preferences = typeof defaults;
const key = 'reader.preferences';

function read(value: unknown): Preferences {
  const raw = value as Partial<Preferences> | null;
  const valid = (n: unknown, min: number, max: number, fallback: number) =>
    typeof n === 'number' && n >= min && n <= max ? n : fallback;
  return {
    paper: typeof raw?.paper === 'string' && Object.hasOwn(papers, raw.paper) ? raw.paper : 'auto',
    type: raw?.type === 'serif' || raw?.type === 'ui' ? raw.type : 'book',
    images: raw?.images === 'inline' ? 'inline' : 'side',
    size: valid(raw?.size, 15, 28, defaults.size),
    spacing: valid(raw?.spacing, 1.3, 2, defaults.spacing),
    letters: valid(raw?.letters, -3, 15, 0),
    words: valid(raw?.words, -5, 50, 0),
    width: valid(raw?.width, 48, 88, defaults.width),
    time: raw?.time !== false,
  };
}

export function usePreferences(workspace: string) {
  const [prefs, set] = useState(defaults);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void api.invoke('appState:get', workspace, key).then(value => {
      if (live) set(read(value));
    }).catch(() => {}).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [workspace]);
  const update = (change: Partial<Preferences>) => {
    const next = { ...prefs, ...change };
    set(next);
    void api.invoke('appState:set', workspace, key, next);
  };
  return { prefs, update, loaded };
}

export function PreferencesPanel({ prefs, update }: ReturnType<typeof usePreferences>) {
  const slider = (name: 'size' | 'spacing' | 'width' | 'letters' | 'words', label: string, min: number, max: number, step: number, unit = '') => (
    <label>{label}
      <input type="range" aria-label={label} aria-valuetext={prefs[name] + unit} min={min} max={max} step={step} value={prefs[name]}
        onChange={event => update({ [name]: event.target.valueAsNumber })} />
      <output>{prefs[name]}{unit}</output>
    </label>
  );
  return (
    <div className="reader-options">
      <div className="reader-paper-heading">Paper
        <button aria-pressed={prefs.paper === 'auto'} onClick={() => update({ paper: 'auto' })}>Follow app</button>
      </div>
      <div className="reader-papers" role="group" aria-label="Paper">
        {Object.entries(papers).map(([paper, label]) => (
          <button key={paper} aria-pressed={prefs.paper === paper} onClick={() => update({ paper })}>
            <span aria-hidden="true" data-paper={paper}>Aa</span>{label}
          </button>
        ))}
      </div>
      <label>Typeface<select value={prefs.type} onChange={e => update({ type: e.target.value })}>
        <option value="book">Book</option><option value="serif">Classic serif</option><option value="ui">Sans serif</option>
      </select></label>
      <label>Images<select aria-label="Images" value={prefs.images} onChange={e => update({ images: e.target.value })}>
        <option value="side">In the margin</option><option value="inline">Inline</option>
      </select></label>
      {slider('size', 'Text size', 15, 28, 1)}
      {slider('spacing', 'Line spacing', 1.3, 2, 0.1)}
      {slider('letters', 'Letter spacing', -3, 15, 1, '%')}
      {slider('words', 'Word spacing', -5, 50, 1, '%')}
      {slider('width', 'Column width', 48, 88, 2)}
      <label>Time remaining<input type="checkbox" checked={prefs.time} onChange={e => update({ time: e.target.checked })} /></label>
      <button onClick={() => update(defaults)}>Reset appearance</button>
    </div>
  );
}
