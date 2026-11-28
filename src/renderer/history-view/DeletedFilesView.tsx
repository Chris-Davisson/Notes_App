import { useEffect, useState } from 'react';
import type { DeletedFile } from '../../contracts/history';
import { api } from '../ipc';
import { formatSize, formatTime } from './labels';
import './history-view.css';

/** Block: history-view (renderer). Deleted Files: the last version of each deleted file, with Restore. */
export function DeletedFilesView({ onRestore }: { onRestore(file: DeletedFile): void }) {
  const [files, setFiles] = useState<DeletedFile[] | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => void api.invoke('history:listDeleted').then((list) => live && setFiles(list));
    load();
    const off = api.on('history:changed', load);
    return () => {
      live = false;
      off();
    };
  }, []);

  return (
    <div className="deleted-files" data-testid="deleted-files">
      {files === null && <div className="history-view__empty">Loading…</div>}
      {files?.length === 0 && <div className="history-view__empty">No deleted files in history.</div>}
      <ul className="deleted-files__list">
        {files?.map((f) => (
          <li key={`${f.path}:${f.deletedAt}`} className="deleted-files__item" data-testid="deleted-file">
            <span className="deleted-files__path">{f.path}</span>
            <span className="history-view__time">{formatTime(f.deletedAt)}</span>
            <span className="history-view__size">{formatSize(f.size)}</span>
            <button type="button" className="history-view__button" onClick={() => onRestore(f)}>
              Restore
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
