import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../styles/Icon';

export interface Picture {
  src: string;
  alt: string;
  caption: string;
}

/** Read only images already resolved by the Markdown renderer. */
export function pictureAt(target: Element): Picture | null {
  const frame = target.closest('.reader-print');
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
  const [zoom, setZoom] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="reader-viewer" ref={dialog} aria-label="Image preview" onCancel={close}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === dialog.current) close(); }}>
      <div className="reader-viewer-bar">
        <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Zoom in'}</button>
        <button type="button" aria-label="Close image" onClick={close}><Icon name="close" /></button>
      </div>
      <div className="reader-viewer-frame" data-zoom={zoom}
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        <img src={picture.src} alt={picture.alt} onClick={() => setZoom(!zoom)} />
      </div>
      {picture.caption && <div className="reader-caption">{picture.caption}</div>}
    </dialog>
  );
}
