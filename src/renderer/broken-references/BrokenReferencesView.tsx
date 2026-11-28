import { useEffect, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { BrokenReference } from '../../contracts/reference-index';
import { api } from '../ipc';
import './broken-references.css';

export interface BrokenReferencesViewProps {
  onOpen(path: WsPath): void;
  /** Points the source's links written as `raw` at `target`; app-shell runs it as an operation. */
  onRepair(source: WsPath, raw: string, target: WsPath): void;
}

const KIND_LABELS: Record<BrokenReference['kind'], string> = {
  mdLink: 'Link',
  mdImage: 'Image',
  mdDefinition: 'Reference',
  wikiLink: 'Wikilink',
  canvasFile: 'Board card',
  htmlLink: 'HTML link',
};

/**
 * Block: broken-references (renderer). Every broken or ambiguous link in a note
 * and file node on a board, with files of the same name to point it at
 * (VISION Clarification 7, "When Repair Is Not Possible").
 */
export function BrokenReferencesView({ onOpen, onRepair }: BrokenReferencesViewProps) {
  const [refs, setRefs] = useState<BrokenReference[] | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => void api.invoke('refs:broken').then((list) => live && setRefs(list));
    load();
    const off = api.on('refs:changed', load);
    return () => {
      live = false;
      off();
    };
  }, []);

  return (
    <div className="broken-refs" data-testid="broken-references">
      {refs === null && <div className="broken-refs__empty">Checking references…</div>}
      {refs?.length === 0 && <div className="broken-refs__empty">No broken references.</div>}
      <ul className="broken-refs__list">
        {refs?.map((r) => (
          <li key={`${r.source}:${r.nodeId ?? ''}:${r.raw}:${r.range?.start ?? ''}`} className="broken-refs__item" data-testid="broken-reference">
            <button type="button" className="broken-refs__source" onClick={() => onOpen(r.source)}>
              {r.source}
            </button>
            <span className="broken-refs__target">
              {KIND_LABELS[r.kind]} to <code>{r.raw}</code> {r.status === 'ambiguous' ? 'matches more than one file' : 'is missing'}
            </span>
            <span className="broken-refs__fixes">
              {r.suggestions.length === 0 && <span className="broken-refs__none">No file with that name</span>}
              {r.suggestions.map((s) => (
                <button key={s} type="button" className="broken-refs__fix" onClick={() => onRepair(r.source, r.raw, s)}>
                  Point at {s}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
