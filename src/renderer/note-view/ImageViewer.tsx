import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../styles/Icon';

export interface Picture {
  src: string;
  alt: string;
  caption: string;
}

/** Read only images already resolved by the Markdown renderer. */
export function pictureAt(target: Element): Picture | null {
  const frame = target.closest('.note-picture');
  const image = frame?.querySelector<HTMLImageElement>('.rich-image > img') ??
    (target.matches('.rich-image > img') && !target.closest('[role=link]') ? target as HTMLImageElement : null);
  return image ? {
    src: image.src,
    alt: image.alt,
    caption: frame?.closest('figure')?.querySelector('figcaption')?.textContent ?? '',
  } : null;
}

export function ImageViewer({ picture, close }: { picture: Picture; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [zoom, setZoom] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="note-viewer" ref={dialog} aria-label="Image preview" onCancel={close}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === dialog.current) close(); }}>
      <div className="note-viewer-bar">
        <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Zoom in'}</button>
        <button type="button" aria-label="Close image" onClick={close}><Icon name="close" /></button>
      </div>
      <div className="note-viewer-frame" data-zoom={zoom}
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        <img src={picture.src} alt={picture.alt} draggable={false}
          onPointerDown={event => {
            drag.current = null;
            if (!zoom || event.button !== 0) return;
            const frame = event.currentTarget.parentElement!;
            drag.current = { x: event.clientX + frame.scrollLeft, y: event.clientY + frame.scrollTop, moved: false };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const start = drag.current;
            if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const frame = event.currentTarget.parentElement!;
            const x = start.x - event.clientX;
            const y = start.y - event.clientY;
            if (Math.hypot(x - frame.scrollLeft, y - frame.scrollTop) > 3) start.moved = true;
            if (start.moved) frame.scrollTo(x, y);
          }}
          onClick={() => { if (!drag.current?.moved) setZoom(!zoom); }} />
      </div>
      {picture.caption && <div className="note-caption">{picture.caption}</div>}
    </dialog>
  );
}
