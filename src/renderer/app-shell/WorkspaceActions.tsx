import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CommandRegistry } from '../../contracts/command-palette';
import type { WsPath } from '../../contracts/paths';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import type { FileTreeHandle } from '../file-tree';
import { isNotebookPageFile } from './binder-model';
import './workspace-actions.css';

const symbols = {
  newNote: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h4',
  newPage: 'M5 3h15v18H5z M9 3v18 M3 7h4 M3 12h4 M3 17h4 M13 8h4',
  newBoard: 'M3 4h8v6H3z M13 14h8v6h-8z M7 10v7h6 M11 7h6v7',
  newKanban: 'M3 4h18v16H3z M7 8v6 M12 8v3 M17 8v8',
  searchWorkspace: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  add: 'M5 12h14 M12 5v14',
  down: 'M6 9l6 6 6-6',
  terminal: 'M4 6l6 6-6 6 M12 18h8',
  folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18',
};

function Icon({ name }: { name: keyof typeof symbols }) {
  return <svg aria-hidden="true" width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={symbols[name]} /></svg>;
}

const kinds = { newNote: 'Markdown note', newPage: 'Notebook page', newBoard: 'Canvas board', newKanban: 'Kanban board' };
type Kind = keyof typeof kinds;

interface Actions {
  notebook: boolean;
  registry: CommandRegistry;
  destination: string;
}

export function WorkspaceActions({ notebook, registry, destination }: Actions) {
  const [expanded, setExpanded] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const primary = notebook ? 'newPage' : 'newNote';
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: Event) => { if (!picker.current?.contains(e.target as Node)) setExpanded(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    picker.current?.querySelector<HTMLButtonElement>('.workspace-picker button')?.focus();
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [expanded]);

  return (
    <div className="workspace-actions">
      <div className="workspace-modes" role="group" aria-label="View mode">
        {['Workspace', 'Notebook'].map((label) => {
          const selected = (label === 'Notebook') === notebook;
          return <button key={label} aria-pressed={selected} data-testid={selected ? undefined : 'shell-mode-toggle'}
            onClick={() => !selected && registry.run('toggleNotebookMode')}>{label}</button>;
        })}
      </div>
      <div className="workspace-tools">
        <div className="workspace-create" ref={picker} onKeyDown={(e) => {
          if (!expanded) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            setExpanded(false);
            trigger.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.workspace-picker button')];
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
          }
        }}>
          <button data-testid="capture" title={`New ${kinds[primary]} in ${destination} (${registry.bindingOf('capture') ?? ''})`}
            onClick={() => { setExpanded(false); registry.run('capture'); }}><Icon name="add" />New</button>
          <button ref={trigger} aria-expanded={expanded} aria-label="Choose what to create" onClick={() => setExpanded(!expanded)}><Icon name="down" /></button>
          {expanded && <div className="workspace-picker" role="group" aria-label="Create a file">
            <span title={destination}>New in {destination}</span>
            {(Object.keys(kinds) as Kind[]).map((id) => <button key={id} onClick={() => { setExpanded(false); registry.run(id); }}>
              <Icon name={id} />{kinds[id]}
            </button>)}
          </div>}
        </div>
        <button data-testid="workspace-search" title={registry.bindingOf('searchWorkspace')} onClick={() => registry.run('searchWorkspace')}><Icon name="searchWorkspace" />Search</button>
        {!notebook && <button className="workspace-terminal" data-testid="new-terminal" title="New terminal" aria-label="New terminal" onClick={() => registry.run('newTerminal')}><Icon name="terminal" /></button>}
      </div>
    </div>
  );
}

export function StartPane({ tree, notebook, registry, destination, onOpen }: Actions & { tree: FileTreeHandle; onOpen(path: WsPath): void }) {
  const rows = useSyncExternalStore(tree.subscribe, tree.rows);
  const recent = useMemo(() => {
    void rows;
    return tree.entries().filter((item) => item.kind === 'file' && isNotebookPageFile(item.path))
      .sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path)).slice(0, 5);
  }, [tree, rows]);
  const actions: Kind[] = notebook ? ['newPage', 'newNote'] : ['newNote', 'newPage'];
  return (
    <div className="start-pane" data-testid="start-pane">
      <section>
        <h1><Icon name="folder" />{destination}</h1>
        <div className="start-pane__actions">
          {actions.map((id) => <button key={id} onClick={() => registry.run(id)}>
            <Icon name={id} /><strong>{id === 'newNote' ? 'New note' : 'New page'}</strong>
            <span>{id === 'newNote' ? 'Write in Markdown' : 'Arrange text and media'}</span>
          </button>)}
        </div>
        <button className="start-pane__row start-pane__search" onClick={() => registry.run('searchWorkspace')}>
          <Icon name="searchWorkspace" />Search workspace<kbd>{registry.bindingOf('searchWorkspace')}</kbd>
        </button>
        {recent.length > 0 && <>
          <h2>Recently modified</h2>
          {recent.map(({ path }) => (
            <button key={path} className="start-pane__row" title={path} onClick={() => onOpen(path)}>
              <Icon name={/\.page$/i.test(path) ? 'newPage' : /\.kanban$/i.test(path) ? 'newKanban' : /\.canvas$/i.test(path) ? 'newBoard' : 'newNote'} />
              <span>{wsBasename(path)}</span><small>{wsDirname(path)}</small>
            </button>
          ))}
        </>}
      </section>
    </div>
  );
}

export function Welcome({ open, selfEdit }: { open(): void; selfEdit?: () => void }) {
  return (
    <main className="start-pane">
      <section>
        <h1><Icon name="newPage" />Open a workspace</h1>
        <p>Choose a folder on your computer. Your notes, pages and boards stay in that folder as ordinary files.</p>
        <button type="button" className="app-shell__button" onClick={open}>Open Folder…</button>
        {selfEdit && <details><summary>Developer tools</summary><button type="button" className="app-shell__link" onClick={selfEdit}>Self-Edit Notes App Source</button></details>}
      </section>
    </main>
  );
}
