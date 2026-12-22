import { type RefObject, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { Annotation, ReadingPlaces } from '../view-renderers/reading-places';
import { capture, markPassages } from './annotations';

const none: readonly Annotation[] = [];

/** Personal highlights, kept in the app and never in the file. */
export function useHighlights(store: ReadingPlaces, path: WsPath, page: RefObject<HTMLElement | null>, enabled: boolean, layout: readonly unknown[]) {
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [positions, setPositions] = useState(new Map<string, number>());
  const saved = useSyncExternalStore(store.subscribe, () => store.get(path).annotations ?? none);
  const all = enabled ? saved : none;
  useLayoutEffect(() => {
    if (!all.length) return;
    const marks = markPassages(page.current!, all);
    setPositions(marks.positions);
    return marks.clear;
  }, [all, ...layout]);

  const existing = all.some(item => item.id === draft?.id);
  const save = (remove = false) => {
    if (!draft) return;
    store.setAnnotations(path, [...all.filter(item => item.id !== draft.id), ...(remove ? [] : [draft])]);
    setDraft(null);
    window.getSelection()?.removeAllRanges();
  };
  return {
    draft, setDraft,
    /** Starts a highlight from the selected text. */
    select() {
      const selection = window.getSelection();
      if (!enabled || !selection?.rangeCount || selection.isCollapsed) return false;
      const mark = capture(page.current!, selection.getRangeAt(0));
      if (!mark || draft?.note) return false;
      setDraft(mark);
      return true;
    },
    /** Those in one block, or with -1 those whose text is gone. */
    in: (block: number) => all.filter(item => (positions.get(item.id) ?? -1) === block),
    entry: (item: Annotation, open: () => void) => (
      <div key={item.id} className="note-mark-entry">
        <button className="note-annotation" title="Edit highlight" onClick={() => { open(); setDraft(item); }}>{item.note || item.quote}</button>
        <button className="note-remove" aria-label="Remove highlight" title="Remove highlight" onClick={() => {
          store.setAnnotations(path, all.filter(a => a.id !== item.id));
          setDraft(null);
        }}>×</button>
      </div>
    ),
    form: draft && (
      <form className="note-popover note-draft" onSubmit={e => { e.preventDefault(); save(); }}>
        <q>{draft.quote}</q>
        <textarea aria-label="Margin note" placeholder="Add a margin note (optional)" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />
        <button type="submit">{existing ? 'Save' : 'Highlight'}</button>
        <button type="button" onClick={() => setDraft(null)}>Cancel</button>
        {existing && <button type="button" onClick={() => save(true)}>Remove</button>}
      </form>
    ),
  };
}
