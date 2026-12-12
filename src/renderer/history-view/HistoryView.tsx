import { useEffect, useRef, useState } from 'react';
import type { HistoryEntry } from '../../contracts/history';
import type { HistoryViewProps } from '../../contracts/views';
import { editorOptions, languageFor, monaco } from '../code-view/monaco';
import { api } from '../ipc';
import { initialVersion } from './external-changes';
import { entryId, formatSize, formatTime, SOURCE_LABELS } from './labels';
import './history-view.css';

/**
 * Block: history-view (renderer). One file's versions, newest first, with a
 * Monaco diff of the selected version (left) against the file on disk now
 * (right), and Restore, which app-shell runs as an operation (VISION
 * Clarifications 6 and 8).
 */
export function HistoryView({ path, reviewDraft, onRestore }: HistoryViewProps) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [disk, setDisk] = useState<{ text: string; deleted: boolean } | null>(null);
  const [blob, setBlob] = useState<{ hash: string; text: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const models = useRef<{ original: monaco.editor.ITextModel; modified: monaco.editor.ITextModel } | null>(null);

  useEffect(() => {
    let request = 0;
    const load = () => {
      const id = ++request;
      void Promise.all([api.invoke('history:list', path), api.invoke('fs:readText', path)]).then(([list, result]) => {
        if (id !== request) return;
        setEntries(list);
        if (result.ok || result.reason === 'notFound') {
          setDisk({ text: result.ok ? result.content.text : '', deleted: !result.ok });
          setError(null);
        } else {
          setDisk(null);
          setError(result.reason === 'binary' ? 'This file has no text preview.' : 'Could not read the current file.');
        }
      }).catch(() => {
        if (id === request) {
          setDisk(null);
          setError('Could not load file history.');
        }
      });
    };
    load();
    const off = api.on('history:changed', (changed) => changed === path && load());
    return () => {
      request++;
      off();
    };
  }, [path]);

  useEffect(() => { setSelectedId(null); }, [reviewDraft]);
  const selected = entries?.find((e) => entryId(e) === selectedId) ?? initialVersion(entries ?? [], reviewDraft);
  const selectedHash = selected?.hash ?? null;
  const version = blob?.hash === selectedHash ? blob.text : undefined;

  useEffect(() => {
    if (!selectedHash) return;
    let live = true;
    void api.invoke('history:readBlob', selectedHash).catch(() => null).then((text) => {
      if (live) setBlob({ hash: selectedHash, text });
    });
    return () => {
      live = false;
    };
  }, [selectedHash]);

  useEffect(() => {
    if (!host.current) return;
    const original = monaco.editor.createModel('', languageFor(path));
    const modified = monaco.editor.createModel('', languageFor(path));
    const editor = monaco.editor.createDiffEditor(host.current, {
      ...editorOptions(),
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
    });
    editor.setModel({ original, modified });
    models.current = { original, modified };
    return () => {
      models.current = null;
      editor.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [path]);

  useEffect(() => models.current?.original.setValue(version ?? ''), [version]);
  useEffect(() => models.current?.modified.setValue(disk?.text ?? ''), [disk?.text]);

  const same = disk !== null && !disk.deleted && version === disk.text;
  const caption = selected ? `${SOURCE_LABELS[selected.source]}, ${formatTime(selected.time)} ↔ ${disk?.deleted ? 'deleted from disk' : 'on disk now'}` : 'Select a version';
  return (
    <div className="history-view" data-testid="history-view">
      <ul className="history-view__list" aria-label="Versions">
        {entries?.length === 0 && <li className="history-view__empty">No versions recorded yet.</li>}
        {entries?.map((e) => (
          <li key={entryId(e)}>
            <button
              type="button"
              className={`history-view__entry${selected === e ? ' is-selected' : ''}`}
              data-testid="history-entry"
              data-source={e.source}
              aria-pressed={selected === e}
              onClick={() => setSelectedId(entryId(e))}
            >
              <span className="history-view__source">{SOURCE_LABELS[e.source]}</span>
              <span className="history-view__time">{formatTime(e.time)}</span>
              <span className="history-view__size">{formatSize(e.size)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="history-view__detail">
        <div className="history-view__bar">
          <span className="history-view__caption" role="status">{error ?? (version === null ? 'This saved version is unavailable.' : caption)}</span>
          <button type="button" className="history-view__button" disabled={!selected || !disk || version == null || same} onClick={() => selected && onRestore(selected)}>
            {same ? 'Same as on disk' : 'Restore'}
          </button>
        </div>
        <div ref={host} className="history-view__diff" />
      </div>
    </div>
  );
}
