import { FileIcon } from '../styles/Icon';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { TREE_DRAG_TYPE } from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import { isSafeFileName, wsBasename } from '../../shared/workspace-path';
import type { FileTreeHandle } from '../file-tree';
import { buildBinderSections, buildSectionContents, sectionOfPath, type BinderPageItem, type BinderSection } from './binder-model';
import './binder-sidebar.css';

export interface BinderSidebarProps {
  tree: FileTreeHandle;
  activePath: WsPath | null;
  /** Optional one-shot request to start inline renaming a newly created item (e.g. New Board). */
  renameRequest?: { path: WsPath; token: number } | null;
  onOpen(path: WsPath): void;
  onSection(section: WsPath): void;
  onNewPage(section: WsPath): Promise<void>;
  onNewKanban(section: WsPath): Promise<void>;
  onOpenSettings(): void;
}

type InlineEdit =
  | { kind: 'newSection' }
  | { kind: 'rename'; path: WsPath; initial: string; keepExt: string };

interface MenuState {
  x: number;
  y: number;
  items: { label: string; run(): void; danger?: boolean }[];
}

/**
 * Block: app-shell (renderer). OneNote-style 2-column Binder sidebar
 * (Sections -> Pages) backed directly by plain folders and files on disk.
 */
export function BinderSidebar({ tree, activePath, renameRequest, onOpen, onSection, onNewPage, onNewKanban, onOpenSettings }: BinderSidebarProps) {
  const [rev, setRev] = useState(0);
  useEffect(() => tree.subscribe(() => setRev((n) => n + 1)), [tree]);

  const entries = useMemo(() => {
    void rev;
    return tree.entries();
  }, [tree, rev]);

  const sections = useMemo(() => buildBinderSections(entries), [entries]);
  const [selectedSection, setSelectedSection] = useState<WsPath>(() => sectionOfPath(activePath));
  const [showAssets, setShowAssets] = useState(false);
  const [editing, setEditing] = useState<InlineEdit | null>(null);
  const [draft, setDraft] = useState('');
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handledRenameTokenRef = useRef(0);

  // Follow the active file's section whenever the user opens a file from Quick Open / Search / Links.
  useEffect(() => {
    if (!activePath) return;
    setSelectedSection(sectionOfPath(activePath));
  }, [activePath]);

  // If the selected section folder was deleted, fall back cleanly to Quick Notes.
  const activeSection = useMemo<WsPath>(() => {
    if (sections.some((s) => s.id === selectedSection)) return selectedSection;
    return '' as WsPath;
  }, [sections, selectedSection]);
  useEffect(() => onSection(activeSection), [activeSection, onSection]);

  const sectionObj = sections.find((s) => s.id === activeSection) ?? sections[0]!;
  const contents = useMemo(() => buildSectionContents(entries, activeSection, showAssets), [entries, activeSection, showAssets]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  // Honor one-shot inline rename requests (e.g. newly created `.canvas` boards).
  useEffect(() => {
    if (!renameRequest || renameRequest.token <= handledRenameTokenRef.current) return;
    if (!entries.some((e) => e.path === renameRequest.path)) return;
    handledRenameTokenRef.current = renameRequest.token;
    setSelectedSection(sectionOfPath(renameRequest.path));
    const base = wsBasename(renameRequest.path);
    const dot = base.lastIndexOf('.');
    const ext = dot > 0 ? base.slice(dot) : '';
    const keepExt = ext === '.page' || ext === '.md' || ext === '.canvas' || ext === '.kanban' ? ext : '';
    const stem = keepExt ? base.slice(0, -keepExt.length) : base;
    setError(null);
    setMenu(null);
    setDraft(stem);
    setEditing({ kind: 'rename', path: renameRequest.path, initial: base, keepExt });
  }, [renameRequest, entries]);

  const startNewSection = () => {
    setError(null);
    setMenu(null);
    setDraft('');
    setEditing({ kind: 'newSection' });
  };

  const startRename = (path: WsPath, keepExt = '') => {
    setError(null);
    setMenu(null);
    const base = wsBasename(path);
    const stem = keepExt && base.toLowerCase().endsWith(keepExt.toLowerCase()) ? base.slice(0, -keepExt.length) : base;
    setDraft(stem);
    setEditing({ kind: 'rename', path, initial: base, keepExt });
  };

  const commitEdit = async () => {
    const cur = editing;
    if (!cur) return;
    const name = draft.trim().replace(/\.+$/, '');
    setEditing(null);
    if (!name || !isSafeFileName(name)) {
      if (draft.trim()) setError('Invalid name: avoid \\ / : * ? " < > |, reserved names, or trailing dots.');
      return;
    }
    try {
      if (cur.kind === 'newSection') {
        await tree.run({ type: 'createFolder', parent: '' as WsPath, name });
        setSelectedSection(name as WsPath);
      } else {
        const nextName = cur.keepExt && !name.toLowerCase().endsWith(cur.keepExt.toLowerCase()) ? `${name}${cur.keepExt}` : name;
        if (nextName === cur.initial) return;
        const wasSelectedSection = cur.path === activeSection && cur.keepExt === '';
        if (!(await tree.run({ type: 'rename', path: cur.path, newName: nextName }))) return;
        if (wasSelectedSection) setSelectedSection(nextName as WsPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const showMenu = (clientX: number, clientY: number, items: MenuState['items']) => {
    const x = Math.min(clientX, Math.max(8, window.innerWidth - 200));
    const y = Math.min(clientY, Math.max(8, window.innerHeight - items.length * 32 - 16));
    setMenu({ x, y, items });
  };

  const openSectionMenu = (e: ReactMouseEvent, sec: BinderSection) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedSection(sec.id);
    const items: MenuState['items'] = [
      { label: 'New Page', run: () => void onNewPage(sec.id) },
      { label: 'New Kanban Board', run: () => void onNewKanban(sec.id) },
    ];
    if (sec.id !== '') {
      items.push(
        { label: 'Rename Section', run: () => startRename(sec.id) },
        {
          label: 'Delete Section',
          danger: true,
          run: () => void tree.run({ type: 'trash', path: sec.id }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err))),
        },
      );
    }
    items.push({ label: 'Settings', run: onOpenSettings });
    showMenu(e.clientX, e.clientY, items);
  };

  const openPageMenu = (e: ReactMouseEvent, item: BinderPageItem) => {
    e.preventDefault();
    e.stopPropagation();
    const base = wsBasename(item.path);
    const dot = base.lastIndexOf('.');
    const ext = dot > 0 ? base.slice(dot) : '';
    const keepExt = ext === '.page' || ext === '.md' || ext === '.canvas' || ext === '.kanban' ? ext : '';
    showMenu(e.clientX, e.clientY, [
      { label: 'Rename', run: () => startRename(item.path, keepExt) },
      {
        label: 'Duplicate',
        run: () => void tree.run({ type: 'duplicate', path: item.path }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err))),
      },
      {
        label: 'Delete',
        danger: true,
        run: () => void tree.run({ type: 'trash', path: item.path }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err))),
      },
      { label: 'Settings', run: onOpenSettings },
    ]);
  };

  const openBlankSectionsMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, [
      { label: 'New Section', run: startNewSection },
      { label: 'New Page', run: () => void onNewPage(activeSection) },
      { label: 'New Kanban Board', run: () => void onNewKanban(activeSection) },
      { label: 'Settings', run: onOpenSettings },
    ]);
  };

  const openBlankPagesMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, [
      { label: 'New Page', run: () => void onNewPage(activeSection) },
      { label: 'New Kanban Board', run: () => void onNewKanban(activeSection) },
      { label: 'New Section', run: startNewSection },
      { label: 'Settings', run: onOpenSettings },
    ]);
  };

  const onDragPage = (e: DragEvent, path: WsPath) => {
    e.dataTransfer.setData(TREE_DRAG_TYPE, path);
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  return (
    <div className="binder" data-testid="binder-sidebar" onClick={() => menu && setMenu(null)}>
      <div className="binder__columns">
        {/* Left column: Sections (colored tabs mapped to top-level folders) */}
        <nav className="binder__sections" aria-label="Sections" onContextMenu={openBlankSectionsMenu}>
          <div className="binder__col-title">Sections</div>
          <ul className="binder__list">
            {sections.map((sec) => {
              const isRenaming = editing?.kind === 'rename' && editing.path === sec.id;
              return (
                <li key={sec.id || '__root__'}>
                  {isRenaming ? (
                    <input
                      ref={inputRef}
                      className="binder__input"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => void commitEdit()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitEdit();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className={`binder__section${sec.id === activeSection ? ' is-active' : ''}`}
                      title={sec.name}
                      data-testid={`binder-section-${sec.id || 'root'}`}
                      style={{ '--section-accent': `var(--color-canvas-${sec.accent})` } as CSSProperties}
                      onClick={() => setSelectedSection(sec.id)}
                      onContextMenu={(e) => openSectionMenu(e, sec)}
                    >
                      <span className="binder__section-name">{sec.name}</span>
                      {sec.pageCount > 0 && <span className="binder__count">{sec.pageCount}</span>}
                    </button>
                  )}
                </li>
              );
            })}
            {editing?.kind === 'newSection' && (
              <li>
                <input
                  ref={inputRef}
                  className="binder__input"
                  placeholder="Section name…"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => void commitEdit()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitEdit();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
              </li>
            )}
          </ul>
          <button type="button" className="binder__add" data-testid="binder-add-section" onClick={startNewSection}>
            + Section
          </button>
        </nav>

        {/* Right column: Pages inside the selected section */}
        <nav className="binder__pages" aria-label="Pages" onContextMenu={openBlankPagesMenu}>
          <div className="binder__col-header">
            <span className="binder__col-title" title={sectionObj.name}><span className="binder__current">{sectionObj.name}</span><span className="binder__short">Pages</span></span>
            {contents.assetCount > 0 && (
              <button
                type="button"
                aria-pressed={showAssets}
                className={`binder__filter${showAssets ? ' is-active' : ''}`}
                title="Show images, PDFs, videos, and other files in this section so you can drag them onto a page"
                onClick={() => setShowAssets((v) => !v)}
              >
                {`Files (${contents.assetCount})`}
              </button>
            )}
          </div>
          <div className="binder__page-scroll">
            {contents.groups.length === 0 ? (
              <div className="binder__empty">No pages yet.</div>
            ) : (
              contents.groups.map((group) => (
                <div key={group.label || '__top__'} className="binder__group">
                  {group.label && <div className="binder__group-label">{group.label}</div>}
                  <ul className="binder__list">
                    {group.items.map((item) => {
                      const isRenaming = editing?.kind === 'rename' && editing.path === item.path;
                      return (
                        <li key={item.path}>
                          {isRenaming ? (
                            <input
                              ref={inputRef}
                              className="binder__input"
                              value={draft}
                              onChange={(e) => setDraft(e.target.value)}
                              onBlur={() => void commitEdit()}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitEdit();
                                if (e.key === 'Escape') setEditing(null);
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className={`binder__page${item.path === activePath ? ' is-active' : ''}${!item.isNote ? ' is-asset' : ''}`}
                              data-testid="binder-page"
                              title={item.path}
                              draggable
                              onDragStart={(e) => onDragPage(e, item.path)}
                              onClick={() => onOpen(item.path)}
                              onContextMenu={(e) => openPageMenu(e, item)}
                            >
                              <FileIcon path={item.path} />
                              <span className="binder__page-title">{item.title}</span>
                              {item.badge && !item.isNote && <span className="binder__badge">{item.badge}</span>}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </div>
          <button
            type="button"
            className="binder__add binder__add--primary"
            data-testid="binder-add-page"
            onClick={() => void onNewPage(activeSection)}
          >
            + Page
          </button>
        </nav>
      </div>

      {error && (
        <div className="binder__error" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      {menu && (
        <div
          className="binder__menu"
          role="menu"
          data-testid="binder-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? 'is-danger' : undefined}
              onClick={() => {
                setMenu(null);
                item.run();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
