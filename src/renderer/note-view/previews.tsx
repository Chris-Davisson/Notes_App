import { useEffect, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { ViewServices } from '../../contracts/view-renderers';
import { behavior } from '../../shared/config';
import { excerpt } from '../../shared/note-html/note';
import { wsBasename } from '../../shared/workspace-path';
import { api } from '../ipc';

interface Preview { path: WsPath; block: number; pinned: boolean }

/** A few words from a linked note, beside the link or pinned. */
export function usePreviews({ buffers, open }: ViewServices) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [snippet, setSnippet] = useState('');
  const target = preview?.path;
  useEffect(() => {
    if (!target) return;
    let live = true;
    const bytes = behavior('cardPreviewBytes');
    const buffer = buffers.get(target);
    if (buffer) setSnippet(excerpt(buffer.text.slice(0, bytes), target));
    else {
      setSnippet('Loading…');
      void api.invoke('fs:readPreview', target, bytes).then(result => {
        if (live) setSnippet(result.ok ? excerpt(result.text, target) : 'Preview unavailable');
      }).catch(() => { if (live) setSnippet('Preview unavailable'); });
    }
    return () => { live = false; };
  }, [target, buffers]);
  return {
    block: preview?.block,
    pinned: preview?.pinned ?? false,
    close: () => setPreview(null),
    show(next: Preview) {
      if (preview?.path !== next.path || preview.block !== next.block || preview.pinned !== next.pinned) setPreview(next);
    },
    card: preview && (
      <div className="note-preview">
        <strong>{wsBasename(preview.path).replace(/\.[^.]+$/, '')}</strong>
        <div>{snippet}</div>
        <button onClick={() => open(preview.path)}>Open note</button>
        {!preview.pinned && <button onClick={() => setPreview({ ...preview, pinned: true })}>Pin</button>}
        <button onClick={() => setPreview(null)}>Close</button>
      </div>
    ),
  };
}
