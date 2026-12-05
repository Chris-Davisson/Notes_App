import { useEffect, useState } from 'react';
import type { WsPath } from '../../contracts/paths';
import type { BoardNeighbour, Reference } from '../../contracts/reference-index';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { api } from '../ipc';
import './links-panel.css';

export interface LinksPanelProps {
  /** The active tab's file, or null. */
  path: WsPath | null;
  onOpen(path: WsPath): void;
}

interface Links {
  incoming: Reference[];
  outgoing: Reference[];
  boards: BoardNeighbour[];
}

const EMPTY: Links = { incoming: [], outgoing: [], boards: [] };

/**
 * Block: links-panel (renderer). The active file's links (Phase 6 decision 7):
 * files that link to it, files it links to, and cards joined to it by an edge
 * on a board. Re-queried on `refs:changed`.
 */
export function LinksPanel({ path, onOpen }: LinksPanelProps) {
  const [links, setLinks] = useState<Links>(EMPTY);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    setLinks(EMPTY);
    if (!path) return;
    let live = true;
    const load = () =>
      void Promise.all([api.invoke('refs:incoming', path), api.invoke('refs:outgoing', path), api.invoke('refs:boardNeighbours', path)]).then(
        ([incoming, outgoing, boards]) => live && setLinks({ incoming, outgoing, boards }),
      );
    load();
    const off = api.on('refs:changed', load);
    return () => {
      live = false;
      off();
    };
  }, [path]);

  if (!path) return null;
  const incoming = unique(links.incoming.map((r) => r.source));
  const outgoing = links.outgoing;
  const total = incoming.length + outgoing.length + links.boards.length;
  return (
    <section className="links-panel" data-testid="links-panel">
      <button type="button" className="links-panel__header" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{open ? '▾' : '▸'} Links</span>
        <span className="links-panel__count">{total}</span>
      </button>
      {open && (
        <div className="links-panel__body">
          <Group title="Linked from" empty="No files link here">
            {incoming.map((p) => (
              <FileRow key={p} path={p} onOpen={onOpen} />
            ))}
          </Group>
          <Group title="Links to" empty="No links">
            {unique(outgoing.map((r) => r.target ?? `\0${r.raw}`)).map((t) => {
              if (!t.startsWith('\0')) return <FileRow key={t} path={t as WsPath} onOpen={onOpen} />;
              return (
                <div key={t} className="links-panel__row is-broken" title="Broken or ambiguous">
                  {t.slice(1)}
                </div>
              );
            })}
          </Group>
          {links.boards.length > 0 && (
            <Group title="On boards" empty="">
              {links.boards.map((n) => (
                <div key={`${n.board}#${n.edgeId}`} className="links-panel__edge">
                  <span className="links-panel__arrow">{n.direction === 'out' ? '→' : '←'}</span>
                  {n.other.kind === 'file' ? (
                    <FileRow path={n.other.path} onOpen={onOpen} />
                  ) : (
                    <span className="links-panel__card">{n.other.kind === 'text' ? n.other.text || 'Text card' : 'Card'}</span>
                  )}
                  {n.label && <span className="links-panel__label">{n.label}</span>}
                  <button type="button" className="links-panel__board" title={n.board} onClick={() => onOpen(n.board)}>
                    {wsBasename(n.board)}
                  </button>
                </div>
              ))}
            </Group>
          )}
        </div>
      )}
    </section>
  );
}

function Group({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <div className="links-panel__group">
      <div className="links-panel__title">{title}</div>
      {children.length ? children : <div className="links-panel__empty">{empty}</div>}
    </div>
  );
}

function FileRow({ path, onOpen }: { path: WsPath; onOpen(path: WsPath): void }) {
  return (
    <button type="button" className="links-panel__row" title={path} onClick={() => onOpen(path)}>
      <span>{wsBasename(path)}</span>
      <span className="links-panel__folder">{wsDirname(path)}</span>
    </button>
  );
}

const unique = <T,>(xs: T[]): T[] => [...new Set(xs)];
