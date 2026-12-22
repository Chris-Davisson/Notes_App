import { useLayoutEffect, useRef, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { wsDirname } from '../../shared/workspace-path';
import { isImagePath } from '../rich-editor/context';
import { addImage, addNote, type Anchor } from './margin';

interface Props {
  files: WhiteboardFiles;
  path: WsPath;
  source: string;
  anchor: Anchor;
  apply(text: string): void;
  close(): void;
}

export function MarginDialog({ files, path, source, anchor, apply, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState(false);
  const [note, setNote] = useState('');
  const [caption, setCaption] = useState('');
  const [selected, setSelected] = useState('');
  const [upload, setUpload] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  /** Closes first, because focus cannot move to the page behind an open dialog. */
  const finish = (next: string) => {
    dialog.current!.close();
    apply(next);
  };
  const submit = async () => {
    if (!image) return finish(addNote(source, anchor.end, note));
    setBusy(true);
    try {
      let file = selected as WsPath;
      if (upload && files.importImages) {
        const data = new DataTransfer();
        data.items.add(upload);
        const imported = await files.importImages(data, wsDirname(path));
        if (!imported[0]) throw new Error();
        file = imported[0];
      }
      if (dialog.current?.open) finish(addImage(source, anchor.start, path, file, caption));
    } catch {
      setError('Could not add this image. Try a workspace image.');
    } finally { setBusy(false); }
  };
  return (
    <dialog ref={dialog} className="reader-add-dialog" aria-label="Add to margin" onCancel={close} onKeyDown={e => e.stopPropagation()}>
      <form onSubmit={e => { e.preventDefault(); void submit(); }}>
        <strong>Add to margin</strong>
        <div>
          <button type="button" aria-pressed={!image} onClick={() => setImage(false)}>Side note</button>
          <button type="button" aria-pressed={image} onClick={() => setImage(true)}>Image</button>
        </div>
        {image ? <>
          <select aria-label="Workspace image" value={selected} onChange={e => setSelected(e.target.value)} disabled={!!upload}>
            <option value="">Choose a workspace image</option>
            {files.files().filter(isImagePath).map(p => <option key={p}>{p}</option>)}
          </select>
          {files.importImages && <label>Or import an image
            <input type="file" accept="image/*" onChange={e => setUpload(e.target.files?.[0])} />
          </label>}
          <input aria-label="Image caption" placeholder="Caption (optional)" value={caption} onChange={e => setCaption(e.target.value)} />
        </> : <textarea autoFocus aria-label="Side note" placeholder="Write a side note" value={note} onChange={e => setNote(e.target.value)} />}
        {error && <span role="alert">{error}</span>}
        <div>
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" disabled={busy || (image ? !selected && !upload : !note.trim())}>Add</button>
        </div>
      </form>
    </dialog>
  );
}
