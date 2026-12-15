import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import { findNotes } from './note-actions';
import './task-prompt.css';

interface Props {
  files: WsPath[];
  append(path: WsPath, text: string): Promise<void>;
  close(): void;
}

export function AppendNotePrompt({ files, append, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const matches = useMemo(() => findNotes(files, query), [files, query]);
  const path = matches.length === 1 ? matches[0] : matches.find((p) => p === selected);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  return (
    <dialog className="task-prompt" ref={dialog} aria-labelledby="append-title" onCancel={(e) => {
      e.preventDefault();
      if (!saving) close();
    }}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!path || !text.trim() || saving) return;
        setSaving(true);
        void append(path, text).catch((reason: unknown) => {
          setError(reason instanceof Error ? reason.message : String(reason));
          setSaving(false);
        });
      }}>
        <h2 id="append-title">Append to Markdown note</h2>
        <label>Find by name or folder
          <input type="search" value={query} disabled={saving} onChange={(e) => {
            setQuery(e.target.value);
            setSelected('');
            setError('');
          }} />
        </label>
        <label>Note
          <select value={path ?? ''} disabled={saving || !matches.length}
            onChange={(e) => { setSelected(e.target.value); setError(''); }}>
            <option value="">{matches.length ? 'Choose a note' : 'No matching notes'}</option>
            {matches.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label>Text to add on a new line
          <textarea rows={4} value={text} readOnly={saving} onChange={(e) => { setText(e.target.value); setError(''); }} />
        </label>
        {error ? <p role="alert">{error}</p> : <p>This saves the note immediately.</p>}
        <div className="move-prompt__actions">
          <button type="button" disabled={saving} onClick={close}>Cancel</button>
          <button className="is-primary" type="submit" disabled={saving || !path || !text.trim()}>Append</button>
        </div>
      </form>
    </dialog>
  );
}
