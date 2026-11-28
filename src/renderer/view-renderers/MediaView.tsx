import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { BufferStore } from '../../contracts/buffer-store';
import { mediaUrl } from '../../contracts/media-protocol';
import type { WsPath } from '../../contracts/paths';
import type { ViewRendererProps } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { wsBasename } from '../../shared/workspace-path';
import { lengthToken } from '../tokens';
import { parseCsv } from './csv';

/**
 * Data/Media View (VISION Clarification 3): images and SVG, video and audio
 * stream through `canvas-file://` (the bytes never enter renderer memory);
 * CSV is a table over the file's buffer; a PDF is a `canvas-file://` frame
 * shown by Chromium's own viewer (Phase 5 decision 17). The URL carries the
 * mtime, so a changed PDF reloads.
 */
export function MediaView({ path, services, onReady }: Pick<ViewRendererProps, 'path' | 'services' | 'onReady'>) {
  const stat = useSyncExternalStore(services.files.subscribe, () => services.files.stat(path));
  const kind = fileKindOf(path);
  useEffect(() => onReady(), [onReady]);

  if (kind === 'csv') return <CsvTable path={path} buffers={services.buffers} />;
  if (!stat) return <div className="media-view media-view--message">Not found</div>;
  const url = mediaUrl(services.workspaceId, path, stat.mtimeMs);
  switch (kind) {
    case 'image':
      return (
        <div className="media-view media-view--image" data-testid="media-view">
          <img src={url} alt={wsBasename(path)} draggable={false} />
        </div>
      );
    case 'video':
      return (
        <div className="media-view media-view--image" data-testid="media-view">
          <video src={url} controls preload="metadata" />
        </div>
      );
    case 'audio':
      return (
        <div className="media-view media-view--message" data-testid="media-view">
          <audio src={url} controls preload="metadata" />
        </div>
      );
    case 'pdf':
      // No `sandbox` attribute: a sandboxed frame cannot host the viewer.
      return (
        <div className="media-view media-view--pdf" data-testid="media-view">
          <iframe src={url} title={wsBasename(path)} referrerPolicy="no-referrer" data-testid="pdf-frame" />
        </div>
      );
    default:
      return <div className="media-view media-view--message">No preview for this file type.</div>;
  }
}

/** A virtualized table over the buffer: re-parsed when the text changes. */
function CsvTable({ path, buffers }: { path: WsPath; buffers: BufferStore }) {
  const [text, setText] = useState(() => buffers.get(path)?.text ?? '');
  useEffect(() => {
    setText(buffers.get(path)?.text ?? '');
    return buffers.subscribe(path, (e) => {
      if (e.type === 'reloaded' || e.type === 'changed') setText(buffers.get(path)?.text ?? '');
    });
  }, [buffers, path]);
  const rows = useMemo(() => parseCsv(text), [text]);
  const columns = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const scroller = useRef<HTMLDivElement>(null);
  const rowHeight = lengthToken('size', 'row-height');
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => rowHeight, overscan: 20 });

  return (
    <div ref={scroller} className="media-view media-view--table" data-testid="csv-view">
      <div className="csv-table" style={{ height: virtualizer.getTotalSize(), ['--columns' as string]: columns }}>
        {virtualizer.getVirtualItems().map((item) => (
          <div key={item.index} className={`csv-table__row${item.index === 0 ? ' is-header' : ''}`} style={{ top: item.start, height: rowHeight }}>
            {Array.from({ length: columns }, (_, c) => (
              <span key={c} className="csv-table__cell" title={rows[item.index]![c] ?? ''}>
                {rows[item.index]![c] ?? ''}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
