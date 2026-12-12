import type { WsPath } from '../../contracts/paths';
import type { SearchSnippet } from '../../contracts/text-index';

/**
 * Block: view-renderers. "Open at this line" (Phase 6 decision 6): a search
 * result asks for a line; views of the file showing now take it at once, and
 * a view that mounts within a few seconds (the one the click opens) takes it
 * as it mounts.
 */
type Listener = (line: number, snippet: SearchSnippet) => void;

const PENDING_MS = 5000;
const pending = new Map<string, { snippet: SearchSnippet; at: number }>();
const listeners = new Map<string, Set<Listener>>();
const pendingTitle = new Map<string, number>();

export function requestReveal(path: WsPath, snippet: SearchSnippet): void {
  for (const l of listeners.get(path) ?? []) l(snippet.line, snippet);
  pending.set(path, { snippet, at: Date.now() });
}

/** Asks a newly created Notebook Page to open with its inline title input focused and selected. */
export function requestTitleFocus(path: WsPath): void {
  pendingTitle.set(path, Date.now());
}

/** Consumes a pending title-focus request for `path` (one-shot within `PENDING_MS`). */
export function takeTitleFocus(path: WsPath): boolean {
  const at = pendingTitle.get(path);
  if (at === undefined) return false;
  pendingTitle.delete(path);
  return Date.now() - at < PENDING_MS;
}

/** A view of `path` takes reveals from now on, starting with one asked for just before it mounted. */
export function onReveal(path: WsPath, listener: Listener): () => void {
  let set = listeners.get(path);
  if (!set) listeners.set(path, (set = new Set()));
  set.add(listener);
  const p = pending.get(path);
  if (p) {
    pending.delete(path);
    if (Date.now() - p.at < PENDING_MS) listener(p.snippet.line, p.snippet);
  }
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(path);
  };
}
