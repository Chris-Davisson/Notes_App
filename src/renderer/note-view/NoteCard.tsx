import { useMemo } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { readNote } from '../../shared/note-html/note';
import { drawNote, fill, noteSlots } from './content';
import { templates } from './templates';
import '../rich-editor/rich-doc.css';
import './note-view.css';

/**
 * A note as a wiki page inside a Page or Canvas card: the Wiki template with
 * only the slots that show the note, so a click selects the card.
 */
export function NoteCard({ path, text, workspaceId, files }: { path: WsPath; text: string; workspaceId: string; files: WhiteboardFiles }) {
  const page = useMemo(() => {
    const note = readNote(text, path);
    const slots = noteSlots(note, drawNote(note, { basePath: path, workspaceId, files }), false);
    return note.blocks.length ? slots : { ...slots, body: ({ part }: Record<string, string>) => part === 'lead' && <p className="note-empty">This note is empty.</p> };
  }, [text, path, workspaceId, files]);
  return <div className="note look-article is-card" data-testid="card-article">{fill(templates.article.layout, page)}</div>;
}
