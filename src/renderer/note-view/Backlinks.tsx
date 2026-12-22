import { useEffect, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import { FileIcon } from '../styles/Icon';

/** Every note that links here. */
export function Backlinks({ path, open, heading }: { path: WsPath; open(path: WsPath): void; heading: string | undefined }) {
  const [incoming, setIncoming] = useState<WsPath[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => void api.invoke('refs:incoming', path).then(refs => {
      if (live) setIncoming([...new Set(refs.map(ref => ref.source).filter(source => source !== path))]);
    });
    load();
    const off = api.on('refs:changed', load);
    return () => {
      live = false;
      off();
    };
  }, [path]);
  return incoming.length > 0 && (
    <footer className="note-backlinks" data-testid="article-backlinks">
      {heading && <h2>{heading}</h2>}
      <ul>
        {incoming.map(source => (
          <li key={source}>
            <button type="button" onClick={() => open(source)} title={source}>
              <FileIcon path={source} />
              <span>{wsBasename(source).replace(/\.(md|markdown|mdx)$/i, '')}</span>
              {wsDirname(source) && <span className="note-backlink-folder">{wsDirname(source)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </footer>
  );
}
