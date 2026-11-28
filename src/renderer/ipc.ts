import type { NotesApi } from '../contracts/ipc';

declare global {
  interface Window {
    notesApi: NotesApi;
  }
}

/** The renderer's only route to the main process. */
export const api: NotesApi = window.notesApi;
