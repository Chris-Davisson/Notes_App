import type { FormatAction } from '../../contracts/app';
import type { FormatAdapter } from './FormatToolbar';

export type FormatHandler = (action: FormatAction) => void;

interface ActiveEntry {
  handler: FormatHandler;
  container: HTMLElement | null;
}

/**
 * Block: view-renderers. Tracks the editor that currently owns text focus so
 * native context-menu formatting actions (`app:formatAction`) apply cleanly to
 * whichever editor (Rich, Markdown, or Notebook Page column) was right-clicked,
 * and never mutate an unfocused background editor.
 */
let current: ActiveEntry | null = null;

export function setActiveFormatHandler(handler: FormatHandler | null, container: HTMLElement | null = null): () => void {
  if (!handler) {
    current = null;
    return () => {};
  }
  const entry: ActiveEntry = { handler, container };
  current = entry;
  return () => {
    if (current === entry) current = null;
  };
}

export function dispatchActiveFormat(action: FormatAction): void {
  if (!current) return;
  // Guard: if a container is bound and focus moved to an unrelated input (e.g. Search or Title), ignore.
  if (current.container && document.activeElement && !current.container.contains(document.activeElement)) return;
  current.handler(action);
}

/** Wraps a `FormatAdapter` (RichNoteView / MarkdownView) into a `FormatHandler`. */
export function formatHandlerForAdapter(adapter: FormatAdapter): FormatHandler {
  return (action) => {
    switch (action) {
      case 'bold':
      case 'italic':
      case 'strike':
      case 'code':
        adapter.toggleMark(action);
        break;
      case 'h1':
      case 'h2':
      case 'h3':
      case 'paragraph':
        adapter.setBlock(action);
        break;
      case 'bullet':
      case 'ordered':
      case 'check':
        adapter.toggleList(action);
        break;
      case 'quote':
        adapter.toggleQuote();
        break;
    }
    adapter.focus();
  };
}
