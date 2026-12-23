import { Nearby } from './Nearby';
import { CloneWorkspace } from '../theme-engine/CloneWorkspace';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CommandRegistry } from '../../contracts/command-palette';
import type { WsPath } from '../../contracts/paths';
import { CREATIONS, offersCommand, shows, type FeatureSettings, type ViewModes } from '../../contracts/theme-engine';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import type { FileTreeHandle } from '../file-tree';
import { isNotebookPageFile } from './binder-model';
import { FileIcon, Icon } from '../styles/Icon';
import './workspace-actions.css';

const icons = { newNote: 'note', newArticle: 'article', newPage: 'page', newKanban: 'kanban', newBoard: 'board', newFile: 'code' } as const;
interface Actions {
  notebook: boolean;
  /** Modes offered (Settings → Display); the switch shows only with both. */
  modes?: ViewModes;
  settings?: FeatureSettings | null;
  registry: CommandRegistry;
  destination: string;
}

export function WorkspaceActions({ notebook, modes = 'both', settings, registry, destination }: Actions) {
  const [expanded, setExpanded] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const primary = notebook && shows(settings, 'showPages') ? 'Notebook page' : 'Markdown note';
  const [more, setMore] = useState(false);
  const choices = CREATIONS.filter(({ id }) => more || offersCommand(settings, id));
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
  useEffect(() => {
    if (more && expanded) picker.current?.querySelector<HTMLButtonElement>('[data-extra]')?.focus();
  }, [more, expanded]);

  return (
    <div className="workspace-actions">
      {modes === 'both' && <div className="workspace-modes" role="group" aria-label="View mode">
        {['Workspace', 'Notebook'].map((label) => {
          const selected = (label === 'Notebook') === notebook;
          return <button key={label} aria-pressed={selected} aria-label={label} title={label} data-testid={selected ? undefined : 'shell-mode-toggle'}
            onClick={() => !selected && registry.run('toggleNotebookMode')}><Icon name={label === 'Workspace' ? 'board' : 'page'} /><span>{label}</span></button>;
        })}
      </div>}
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
          <button data-testid="capture" aria-label="New" title={`New ${primary} in ${destination} (${registry.bindingOf('capture') ?? ''})`}
            onClick={() => { setExpanded(false); registry.run('capture'); }}><Icon name="add" /><span>New</span></button>
          <button ref={trigger} aria-expanded={expanded} aria-label="Choose what to create" onClick={() => { setMore(false); setExpanded(!expanded); }}><Icon name="down" /></button>
          {expanded && <div className="workspace-picker" role="group" aria-label="Create a file">
            <span title={destination}>New in {destination}</span>
            {choices.map(({ id, label }) => <button key={id} data-extra={offersCommand(settings, id) ? undefined : true} onClick={() => { setExpanded(false); registry.run(id); }}>
              <Icon name={icons[id]} />{label}
            </button>)}
            {choices.length < CREATIONS.length && <button onClick={() => setMore(true)}>More…</button>}
          </div>}
        </div>
        <button data-testid="workspace-search" aria-label="Search" title={`Search (${registry.bindingOf('searchWorkspace')})`} onClick={() => registry.run('searchWorkspace')}><Icon name="search" /><span>Search</span></button>
        {!notebook && shows(settings, 'showTerminalButton') && <button className="workspace-terminal" data-testid="new-terminal" title="New terminal" aria-label="New terminal" onClick={() => registry.run('newTerminal')}><Icon name="terminal" /></button>}
      </div>
    </div>
  );
}

/**
 * `onFocus`: keyboard focus reached this start pane. Its buttons run commands
 * against the active pane, and a blank tab can show it in any pane, so the
 * pane it sits in becomes active first (a click does that on pointer-down).
 */
export function StartPane({ tree, settings, notebook, registry, destination, onOpen, onFocus }: Actions & { tree: FileTreeHandle; onOpen(path: WsPath): void; onFocus?(): void }) {
  const rows = useSyncExternalStore(tree.subscribe, tree.rows);
  const recent = useMemo(() => {
    void rows;
    return tree.entries().filter((item) => item.kind === 'file' && isNotebookPageFile(item.path))
      .sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path)).slice(0, 5);
  }, [tree, rows]);
  const actions: (keyof typeof icons)[] = notebook ? ['newPage', 'newNote'] : ['newNote', 'newPage'];
  return (
    <div className="start-pane" data-testid="start-pane" onFocusCapture={onFocus}>
      <section>
        <h1><Icon name="folder" />{destination}</h1>
        <div className="start-pane__actions">
          {actions.filter(id => offersCommand(settings, id)).map((id) => <button key={id} onClick={() => registry.run(id)}>
            <Icon name={icons[id]} /><strong>{id === 'newNote' ? 'New note' : 'New page'}</strong>
            <span>{id === 'newNote' ? 'Write in Markdown' : 'Arrange text and media'}</span>
          </button>)}
        </div>
        {offersCommand(settings, 'newFile') && <button className="start-pane__row" data-testid="start-new-file" onClick={() => registry.run('newFile')}>
          <Icon name="code" />New file
        </button>}
        <button className="start-pane__row start-pane__search" onClick={() => registry.run('searchWorkspace')}>
          <Icon name="search" />Search workspace<kbd>{registry.bindingOf('searchWorkspace')}</kbd>
        </button>
        {recent.length > 0 && <>
          <h2>Recently modified</h2>
          {recent.map(({ path }) => (
            <button key={path} className="start-pane__row" title={path} onClick={() => onOpen(path)}>
              <FileIcon path={path} />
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
        <h1><Icon name="page" />Open a workspace</h1>
        <p>Choose a folder on your computer. Your notes, pages and boards stay in that folder as ordinary files.</p>
        <button type="button" className="app-shell__button" onClick={open}>Open Folder…</button>
        <details className="start-pane__more" data-testid="start-more">
          <summary>Other ways to start</summary>
          <Nearby sessionId={null} />
          <CloneWorkspace sessionId={null} />
        </details>
        {selfEdit && <details><summary>Developer tools</summary><button type="button" className="app-shell__link" onClick={selfEdit}>Self-Edit Notes App Source</button></details>}
      </section>
    </main>
  );
}
