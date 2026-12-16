import { useLayoutEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import { isSafeFileName, wsJoin } from '../../shared/workspace-path';
import './task-prompt.css';

interface Props {
  parent: WsPath;
  note: boolean;
  /** A wiki article: a note that starts from the article template. */
  article?: boolean;
  exists(path: WsPath): boolean;
  create(path: WsPath): Promise<void>;
  close(): void;
}

export function NewFilePrompt({ parent, note, article = false, exists, create, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const base = name.trim();
  const suffix = note ? (/\.(md|mdx|markdown)$/i.test(base) ? '' : '.md') : base.includes('.') ? '' : '.txt';
  const path = isSafeFileName(base) ? wsJoin(parent, base + suffix) : null;
  const warning = !base ? '' : !path ? 'Enter a valid name without folders.' : exists(path) ? 'That name is already in use.' : error;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  return (
    <dialog className="task-prompt" ref={dialog} aria-labelledby="new-file-title" onCancel={(e) => {
      e.preventDefault();
      if (!saving) close();
    }}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!path || warning || saving) return;
        setSaving(true);
        void create(path).catch((reason: unknown) => {
          setError(reason instanceof Error ? reason.message : String(reason));
          setSaving(false);
        });
      }}>
        <h2 id="new-file-title">{article ? 'New article' : note ? 'New note' : 'New file'}</h2>
        <label>{article ? 'Article title' : note ? 'Note name' : 'File name'}
          <input data-testid="new-file-name" placeholder={article ? 'Tidal bore' : note ? 'Meeting notes' : 'example.txt'} value={name}
            readOnly={saving} onChange={(e) => { setName(e.target.value); setError(''); }} />
        </label>
        {warning ? <p role="alert">{warning}</p> : <p>{path || 'In ' + (parent || 'workspace') + (article ? ' · Article in Markdown (.md)' : note ? ' · Markdown (.md)' : ' · Defaults to .txt')}</p>}
        <div className="move-prompt__actions">
          <button type="button" disabled={saving} onClick={close}>Cancel</button>
          <button className="is-primary" type="submit" disabled={!path || !!warning || saving}>Create</button>
        </div>
      </form>
    </dialog>
  );
}
