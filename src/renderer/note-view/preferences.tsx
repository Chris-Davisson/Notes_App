import { useEffect, useState } from 'react';
import { api } from '../ipc';

const papers = {
  white: 'White', light: 'Warm white', sepia: 'Sepia', sage: 'Sage',
  mist: 'Mist', dark: 'Charcoal', midnight: 'Midnight', black: 'Black',
};
const reader = {
  paper: 'auto', type: 'book', images: 'side', size: 20, spacing: 1.6, letters: 0, words: 0, width: 66, time: true,
  layout: 'wide', outline: true, codeSize: 14, wrap: false,
};
const docsDefaults = { ...reader, type: 'ui', size: 16 };

type Preferences = typeof reader;

function read(value: unknown, defaults: Preferences): Preferences {
  const raw = value as Partial<Preferences> | null;
  const valid = (n: unknown, min: number, max: number, fallback: number) =>
    typeof n === 'number' && n >= min && n <= max ? n : fallback;
  return {
    paper: typeof raw?.paper === 'string' && Object.hasOwn(papers, raw.paper) ? raw.paper : 'auto',
    type: raw?.type === 'serif' || raw?.type === 'ui' || raw?.type === 'book' ? raw.type : defaults.type,
    images: raw?.images === 'inline' ? 'inline' : 'side',
    size: valid(raw?.size, 15, 28, defaults.size),
    spacing: valid(raw?.spacing, 1.3, 2, defaults.spacing),
    letters: valid(raw?.letters, -3, 15, 0),
    words: valid(raw?.words, -5, 50, 0),
    width: valid(raw?.width, 48, 88, defaults.width),
    time: raw?.time !== false,
    layout: raw?.layout === 'reading' || raw?.layout === 'full' ? raw.layout : defaults.layout,
    outline: raw?.outline !== false,
    codeSize: valid(raw?.codeSize, 11, 22, defaults.codeSize),
    wrap: raw?.wrap === true,
  };
}

export function usePreferences(workspace: string, docs = false) {
  const defaults = docs ? docsDefaults : reader;
  const key = docs ? 'docs.preferences' : 'reader.preferences';
  const [prefs, set] = useState(defaults);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void api.invoke('appState:get', workspace, key).then(value => {
      if (live) set(read(value, defaults));
    }).catch(() => {}).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [workspace, key, defaults]);
  const update = (change: Partial<Preferences>) => {
    const next = { ...prefs, ...change };
    set(next);
    void api.invoke('appState:set', workspace, key, next);
  };
  return { prefs, update, loaded, docs, defaults };
}

export function PreferencesPanel({ prefs, update, docs, defaults }: ReturnType<typeof usePreferences>) {
  const slider = (name: 'size' | 'spacing' | 'width' | 'codeSize' | 'letters' | 'words', label: string, min: number, max: number, step: number, unit = '') => (
    <label>{label}
      <input type="range" aria-label={label} aria-valuetext={prefs[name] + unit} min={min} max={max} step={step} value={prefs[name]}
        onChange={event => update({ [name]: event.target.valueAsNumber })} />
      <output>{prefs[name]}{unit}</output>
    </label>
  );
  return (
    <div className="note-options">
      {docs && <fieldset>
        <legend>Layout</legend>
        <div className="docs-widths" role="group" aria-label="Page width">
          {Object.entries({ reading: 'Reading', wide: 'Wide', full: 'Full width' }).map(([layout, label]) =>
            <button key={layout} type="button" aria-pressed={prefs.layout === layout} onClick={() => update({ layout })}>{label}</button>)}
        </div>
        <label>Show outline on wide screens<input type="checkbox" checked={prefs.outline} onChange={e => update({ outline: e.target.checked })} /></label>
      </fieldset>}
      <div className="note-paper-heading">Paper
        <button aria-pressed={prefs.paper === 'auto'} onClick={() => update({ paper: 'auto' })}>Follow app</button>
      </div>
      <div className="note-papers" role="group" aria-label="Paper">
        {Object.entries(papers).map(([paper, label]) => (
          <button key={paper} aria-pressed={prefs.paper === paper} onClick={() => update({ paper })}>
            <span aria-hidden="true" data-paper={paper}>Aa</span>{label}
          </button>
        ))}
      </div>
      <label>Typeface<select value={prefs.type} onChange={e => update({ type: e.target.value })}>
        <option value="book">Book</option><option value="serif">Classic serif</option><option value="ui">Sans serif</option>
      </select></label>
      {!docs && <label>Images<select aria-label="Images" value={prefs.images} onChange={e => update({ images: e.target.value })}>
        <option value="side">In the margin</option><option value="inline">Inline</option>
      </select></label>}
      {slider('size', 'Text size', 15, 28, 1)}
      {slider('spacing', 'Line spacing', 1.3, 2, 0.1)}
      {slider('letters', 'Letter spacing', -3, 15, 1, '%')}
      {slider('words', 'Word spacing', -5, 50, 1, '%')}
      {docs ? <fieldset>
        <legend>Code examples</legend>
        {slider('codeSize', 'Code size', 11, 22, 1)}
        <label>Wrap long lines<input type="checkbox" checked={prefs.wrap} onChange={e => update({ wrap: e.target.checked })} /></label>
      </fieldset> : <>
        {slider('width', 'Column width', 48, 88, 2)}
        <label>Time remaining<input type="checkbox" checked={prefs.time} onChange={e => update({ time: e.target.checked })} /></label>
      </>}
      <button onClick={() => update(defaults)}>Reset appearance</button>
    </div>
  );
}
