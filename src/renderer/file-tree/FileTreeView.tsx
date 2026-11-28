import { useVirtualizer } from '@tanstack/react-virtual';
import { type DragEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { TREE_DRAG_TYPE as DRAG_TYPE, type FileTreeViewProps, type TreeCommand, type TreeRow } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import { wsDirname } from '../../shared/workspace-path';
import { lengthToken } from '../tokens';
import './file-tree.css';

const ROOT = '' as WsPath;

type Editing = { mode: 'rename'; path: WsPath; name: string } | { mode: 'createFile' | 'createFolder'; parent: WsPath } | null;

interface Props extends FileTreeViewProps {
  /** Extra context-menu entries for a file (History, from Phase 1b). */
  extraItems?: (row: TreeRow | null) => { label: string; run(): void }[];
}

export function FileTreeView({ tree, activePath, onOpen, onOpenInNewTab, extraItems }: Props) {
  const rows = useSyncExternalStore(tree.subscribe, tree.rows);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowHeight = lengthToken('size', 'row-height');
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => rowHeight, overscan: 12 });
  const [selected, setSelected] = useState<WsPath | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: TreeRow | null } | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string | null>(null);

  // The menu opens at the pointer, flipped up or left where it would run off the window; placed before it paints.
  const menuRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = menu.x + width > window.innerWidth ? menu.x - width : menu.x;
    const top = menu.y + height > window.innerHeight ? menu.y - height : menu.y;
    el.style.left = `${Math.max(0, Math.min(left, window.innerWidth - width))}px`;
    el.style.top = `${Math.max(0, Math.min(top, window.innerHeight - height))}px`;
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const run = (command: TreeCommand) => {
    setError(null);
    tree.run(command).catch((e: Error) => setError(e.message));
  };
  const folderFor = (row: TreeRow | null): WsPath => (!row ? ROOT : row.kind === 'dir' ? row.path : wsDirname(row.path));

  const activate = (row: TreeRow) => {
    setSelected(row.path);
    if (row.kind === 'dir') tree.toggle(row.path);
    else onOpen(row.path);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing) return;
    const index = rows.findIndex((r) => r.path === selected);
    const row = rows[index];
    const move = (to: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (next) {
        setSelected(next.path);
        virtualizer.scrollToIndex(rows.indexOf(next));
      }
    };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (!row) return;
    else if (event.key === 'Enter') activate(row);
    else if (event.key === 'F2') setEditing({ mode: 'rename', path: row.path, name: row.name });
    else if (event.key === 'Delete') run({ type: 'trash', path: row.path });
    else if (event.key === 'ArrowRight' && row.kind === 'dir' && !row.expanded) tree.toggle(row.path);
    else if (event.key === 'ArrowLeft' && row.kind === 'dir' && row.expanded) tree.toggle(row.path);
    else return;
    event.preventDefault();
  };

  const drop = (event: DragEvent, target: WsPath) => {
    const from = event.dataTransfer.getData(DRAG_TYPE) as WsPath;
    event.preventDefault();
    if (from && from !== target && wsDirname(from) !== target && !target.startsWith(`${from}/`)) run({ type: 'move', path: from, newParent: target });
  };

  const submit = (value: string) => {
    const name = value.trim();
    const e = editing;
    setEditing(null);
    if (!e || !name || /[\\/]/.test(name)) return;
    if (e.mode === 'rename') {
      if (name !== e.name) run({ type: 'rename', path: e.path, newName: name });
    } else run({ type: e.mode, parent: e.parent, name });
  };

  const menuItems = (row: TreeRow | null) => [
    { label: 'New File', run: () => setEditing({ mode: 'createFile', parent: folderFor(row) }) },
    { label: 'New Folder', run: () => setEditing({ mode: 'createFolder', parent: folderFor(row) }) },
    ...(row?.kind === 'file' ? [{ label: 'Open in New Tab', run: () => onOpenInNewTab(row.path) }] : []),
    ...(row
      ? [
          { label: 'Rename', run: () => setEditing({ mode: 'rename', path: row.path, name: row.name }) },
          { label: 'Duplicate', run: () => run({ type: 'duplicate', path: row.path }) },
          { label: 'Move to Trash', run: () => run({ type: 'trash', path: row.path }) },
        ]
      : []),
    ...(extraItems?.(row) ?? []),
  ];

  return (
    <div className="file-tree" data-testid="file-tree" data-ready={rows.length > 0 ? 'true' : 'false'}>
      {editing && editing.mode !== 'rename' && (
        <div className="file-tree__create">
          <span className="file-tree__create-label">{editing.mode === 'createFile' ? 'New file' : 'New folder'} in {editing.parent || 'workspace'}</span>
          <NameInput initial="" onDone={submit} />
        </div>
      )}
      {error && (
        <div className="file-tree__error" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      <div
        ref={scrollRef}
        className="file-tree__scroll"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, row: null });
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => drop(e, ROOT)}
      >
        <div className="file-tree__rows" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]!;
            const isEditing = editing?.mode === 'rename' && editing.path === row.path;
            const classes = ['file-tree__row', row.path === activePath && 'is-active', row.path === selected && 'is-selected'].filter(Boolean).join(' ');
            return (
              <div
                key={row.path}
                className={classes}
                style={{ top: item.start, height: rowHeight, ['--depth' as string]: row.depth }}
                data-path={row.path}
                draggable={!isEditing}
                onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, row.path)}
                onDragOver={(e) => row.kind === 'dir' && e.preventDefault()}
                onDrop={(e) => {
                  if (row.kind !== 'dir') return;
                  e.stopPropagation();
                  drop(e, row.path);
                }}
                // The second click of a double-click is the double-click's, not another open.
                onClick={(e) => e.detail <= 1 && activate(row)}
                onDoubleClick={() => row.kind === 'file' && onOpenInNewTab(row.path)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelected(row.path);
                  setMenu({ x: e.clientX, y: e.clientY, row });
                }}
              >
                <span className={`file-tree__twisty ${row.kind === 'dir' ? (row.expanded ? 'is-open' : 'is-closed') : ''}`} />
                {isEditing ? <NameInput initial={editing.name} onDone={submit} /> : <span className="file-tree__name">{row.name}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {menu && (
        <ul ref={menuRef} className="file-tree__menu" style={{ left: menu.x, top: menu.y }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
          {menuItems(menu.row).map((item) => (
            <li
              key={item.label}
              role="menuitem"
              onClick={() => {
                setMenu(null);
                item.run();
              }}
            >
              {item.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NameInput({ initial, onDone }: { initial: string; onDone(value: string): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.focus();
    const dot = initial.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const finish = (value: string) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      ref={ref}
      className="file-tree__input"
      defaultValue={initial}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') finish('');
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
