import { useEffect, useMemo, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { wsBasename } from '../../shared/workspace-path';

/** Suggestions shown at most; typing narrows them. */
const MAX_SHOWN = 50;

/**
 * Locate for a file card whose target is missing (VISION Clarification 7):
 * files with the same name first, then any file matching what is typed.
 */
export function LocateDialog({ missing, files, onPick, onClose }: { missing: string; files: WhiteboardFiles; onPick(path: WsPath): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const all = useMemo(() => files.files(), [files]);
  const name = wsBasename(missing as WsPath).toLowerCase();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q ? all.filter((p) => p.toLowerCase().includes(q)) : all.filter((p) => wsBasename(p).toLowerCase() === name);
    return matches.sort((a, b) => Number(wsBasename(b).toLowerCase() === name) - Number(wsBasename(a).toLowerCase() === name) || a.length - b.length).slice(0, MAX_SHOWN);
  }, [all, query, name]);

  return (
    <div className="wb-dialog" role="dialog" aria-label="Locate file" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className="wb-dialog__title">{`Locate ${missing}`}</div>
      <input ref={input} className="wb-dialog__input" placeholder="Filter by path" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="wb-dialog__list">
        {shown.map((p) => (
          <li key={p}>
            <button type="button" onClick={() => onPick(p)}>
              {p}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="wb-dialog__empty">{query ? 'No matching files' : 'No file with that name; type to search'}</li>}
      </ul>
      <div className="wb-dialog__actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
