import type { NotesApi } from '../../contracts/ipc';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { fileKindOf } from '../../shared/file-kind';
import { isObsidianKanbanMarkdown } from '../../shared/kanban-format';
import type { BufferStoreHandle } from '../buffer-store';

export function findNotes(files: readonly WsPath[], query: string): WsPath[] {
  const needle = query.trim().normalize('NFC').toLowerCase();
  return files.filter((path) => fileKindOf(path) === 'note' && path.toLowerCase().includes(needle)).sort();
}

/** Callers must select a specific workspace entry, even if several titles match. */
export async function appendToNote(
  api: Pick<NotesApi, 'invoke'>,
  buffers: Pick<BufferStoreHandle, 'hasUnsaved' | 'refresh'>,
  sessionId: string,
  path: WsPath,
  addition: string,
) {
  if (fileKindOf(path) !== 'note') throw new Error('Choose a Markdown note.');
  if (!addition.trim() || addition.includes('\0')) throw new Error('Enter text to append.');
  function checkDraft() {
    if (buffers.hasUnsaved(path)) throw new Error('Save or resolve pending edits in this note first.');
  }
  checkDraft();
  const read = await api.invoke('fs:readText', path, sessionId);
  if (!read.ok) throw new Error(read.message ?? 'Could not read the note.');
  const c = read.content;
  if (c.readOnly || !c.contentHash) throw new Error('This note cannot be edited safely.');
  if (isObsidianKanbanMarkdown(c.text)) throw new Error('This is a Kanban board. Choose a Markdown note.');
  const newline = c.eol === 'crlf' ? '\r\n' : '\n';
  const separator = c.text && !c.text.endsWith('\n') ? newline : '';
  const text = c.text + separator + addition.replace(/\r\n?/g, '\n').replace(/\n/g, newline);
  if (new TextEncoder().encode(text).length + (c.bom ? 3 : 0) > behavior('textSizeLimitBytes')) {
    throw new Error('Appending this text would exceed the editable note size limit.');
  }
  checkDraft();
  const result = await api.invoke('fs:writeText', {
    path, text, bom: c.bom, expectedMtimeMs: c.mtimeMs, expectedHash: c.contentHash,
    source: 'rewrite', // Keep this edit separate from typing in History.
  }, sessionId);
  if (!result.ok) throw new Error(result.reason === 'conflict'
    ? 'The note changed. Review it before trying again.' : result.message ?? 'Could not save the note.');

  // A refresh failure after commit must never prompt a duplicate append.
  return buffers.refresh(path).then(() => true, () => false);
}
