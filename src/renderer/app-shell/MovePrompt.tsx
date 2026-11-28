import { useEffect, useRef, useState } from 'react';
import type { MoveOptions } from '../../contracts/operation-stack';
import type { WsPath } from '../../contracts/paths';
import type { MovePlan, MovePlanFile } from '../../contracts/reference-index';
import { wsBasename, wsDirname } from '../../shared/workspace-path';

export interface MovePromptProps {
  from: WsPath;
  to: WsPath;
  plan: MovePlan;
  skip: WsPath[];
  /** Null cancels the move. `always` saves the per-workspace setting. */
  onChoose(choice: MoveOptions | null, always: boolean): void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const total = (files: MovePlanFile[]) => files.reduce((n, f) => n + f.links, 0);

/**
 * The prompt before an in-app rename or move (VISION Clarification 7):
 * *Update N links in M files*, on by default, with HTML links listed and
 * files left alone named.
 */
export function MovePrompt({ from, to, plan, skip, onChoose }: MovePromptProps) {
  const [always, setAlways] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => primary.current?.focus(), []);

  const links = total(plan.rewrites);
  const verb = wsDirname(from) === wsDirname(to) ? `Rename ${wsBasename(from)} to ${wsBasename(to)}` : `Move ${wsBasename(from)} to ${wsDirname(to) || 'the workspace'}`;
  const unsaved = plan.skipped.filter((s) => s.reason === 'unsavedEdits');
  const unlocatable = plan.skipped.filter((s) => s.reason === 'unlocatable');

  return (
    <div
      className="move-prompt__backdrop"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onChoose(null, false);
      }}
    >
      <div className="move-prompt" role="dialog" aria-modal="true" aria-label={verb} data-testid="move-prompt">
        <div className="move-prompt__title">{verb}</div>
        {links > 0 && (
          <details className="move-prompt__group">
            <summary>
              Update {plural(links, 'link')} in {plural(plan.rewrites.length, 'file')}
            </summary>
            <FileList files={plan.rewrites} />
          </details>
        )}
        {plan.listedOnly.length > 0 && (
          <details className="move-prompt__group">
            <summary>{plural(total(plan.listedOnly), 'link')} in HTML files will not be updated</summary>
            <FileList files={plan.listedOnly} />
          </details>
        )}
        {unsaved.length > 0 && (
          <details className="move-prompt__group">
            <summary>{plural(unsaved.length, 'file')} with unsaved edits will keep their old links</summary>
            <FileList files={unsaved} />
          </details>
        )}
        {unlocatable.length > 0 && (
          <details className="move-prompt__group">
            <summary>{plural(total(unlocatable), 'link')} could not be located exactly and will break</summary>
            <FileList files={unlocatable} />
          </details>
        )}
        <label className="move-prompt__always">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          Always update links in this workspace
        </label>
        <div className="move-prompt__actions">
          <button type="button" onClick={() => onChoose(null, false)}>
            Cancel
          </button>
          <button type="button" onClick={() => onChoose({ rewriteReferences: false }, false)}>
            Don't update
          </button>
          <button ref={primary} type="button" className="is-primary" onClick={() => onChoose({ rewriteReferences: true, skip }, always)}>
            {links > 0 ? 'Update links' : 'Move'}
          </button>
        </div>
      </div>
    </div>
  );
}

function FileList({ files }: { files: MovePlanFile[] }) {
  return (
    <ul className="move-prompt__files">
      {files.map((f) => (
        <li key={f.path}>
          {f.path} <span className="move-prompt__count">({f.links})</span>
        </li>
      ))}
    </ul>
  );
}
