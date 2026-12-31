import { TreeMenu, type MenuItem } from './TreeMenu';
import { FileIcon, FolderIcon, Icon } from '../styles/Icon';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  TREE_DRAG_TYPE as DRAG_TYPE,
  TREE_MULTI_DRAG_TYPE as MULTI_DRAG_TYPE,
  type FileTreeViewProps,
  type TreeCommand,
  type TreeRow,
} from '../../contracts/file-tree';
import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import type { AppSettings } from '../../contracts/theme-engine';
import type { FileTreeHandle } from '.';
import { fileLabel, isHiddenPath } from './display';
import { wsBasename, wsDirname, wsIsWithin } from '../../shared/workspace-path';
import { lengthToken } from '../tokens';
import {
  EMPTY_SELECTION,
  findRowByPrefix,
  moveSelection,
  parentRowPath,
  reconcileSelection,
  selectAllRows,
  selectRangeTo,
  selectSingle,
  stepSelection,
  toggleItemSelection,
  topLevelPaths,
  type TreeSelection,
} from './selection';
import './file-tree.css';

// Kept separate from file drags so a grip can never move a file or create a board card.
const ORDER_DRAG = 'application/x-notes-sibling-order';
const ROOT = '' as WsPath;
const NO_PINS: readonly WsPath[] = [];
const IS_MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl+';

type Editing = { mode: 'rename'; path: WsPath; name: string } | { mode: 'createFolder'; parent: WsPath } | null;

interface TreeClipboard {
  mode: 'cut' | 'copy';
  paths: WsPath[];
}

interface Props extends FileTreeViewProps {
  tree: FileTreeHandle;
  importDrop(data: DataTransfer, dir: WsPath, intoTree: boolean): Promise<WsPath[]>;
  locked: boolean;
  onLockChange(locked: boolean): void;
  showHiddenFiles: boolean;
  fileExtensions: AppSettings['fileExtensions'];
  creationItems(parent: WsPath): MenuItem[];
  onNewFile(parent: WsPath): void;
  extraItems?: (row: TreeRow | null, selectedPaths: readonly WsPath[]) => { label: string; run(): void }[];
  /** Optional one-shot request to start inline renaming a newly created item (e.g. New Board). */
  renameRequest?: { path: WsPath; token: number } | null;
  /** Optional one-shot request to highlight and scroll to an item (e.g. after undoing Trash). */
  selectRequest?: { path: WsPath; token: number } | null;
  /** Resolves once any in-flight file operation finishes, returning whether it changed disk. */
  waitPendingRef?: Ref<() => Promise<boolean>>;
  /** Case-insensitive path comparison for nested selection deduplication. */
  caseInsensitive?: boolean;
  /** Return undo ownership to the tree before a file operation starts. */
  onCommandStart?(): void;
  /** Undo (`Mod+Z` while tree has focus). */
  onUndoOperation?(): void;
  /** Redo (`Mod+Shift+Z` / `Ctrl+Y` while tree has focus). */
  onRedoOperation?(): void;
}

export function FileTreeView({ tree, locked: savedLock, onLockChange, importDrop, showHiddenFiles, fileExtensions, activePath, onOpen, onFocusEditor, onOpenInNewTab, creationItems, onNewFile, extraItems, renameRequest, selectRequest, waitPendingRef, caseInsensitive = false, onCommandStart, onUndoOperation, onRedoOperation }: Props) {
  const allRows = useSyncExternalStore(tree.subscribe, tree.rows);
  const rows = useMemo(() => showHiddenFiles ? allRows : allRows.filter(({ path }) => !isHiddenPath(path)), [allRows, showHiddenFiles]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const focusTree = useCallback(() => scrollRef.current?.focus({ preventScroll: true }), []);
  const treeId = useId();
  const pendingCommand = useRef<Promise<boolean> | null>(null);
  const rowHeight = lengthToken('size', 'nav-row');
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => rowHeight, overscan: 12 });

  const [selection, setSelection] = useState<TreeSelection>(EMPTY_SELECTION);
  const focusedIndex = useMemo(() => rows.findIndex((r) => r.path === selection.focused), [rows, selection.focused]);
  const prevRowsRef = useRef<readonly TreeRow[]>(rows);
  const [clipboard, setClipboard] = useState<TreeClipboard | null>(null);
  const [dropTarget, setDropTarget] = useState<WsPath | null>(null);
  /** Manual order: where a dragged row would land, between two rows. */
  const [dropPlace, setDropPlace] = useState<{ path: WsPath; where: 'before' | 'after' } | null>(null);
  const pinned = useSyncExternalStore(tree.subscribe, () => tree.pinned?.() ?? NO_PINS);
  const ordering = useRef<WsPath[]>([]);
  const manualOrder = tree.sortMode?.() === 'manual' && !!tree.reorder;
  const locked = manualOrder && savedLock;
  const [menu, setMenu] = useState<{ x: number; y: number; row: TreeRow | null } | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string | null>(null);

  const typeAheadRef = useRef<{ query: string; at: number }>({ query: '', at: 0 });
  const ctrlHandledRef = useRef(false);
  const pointerRowRef = useRef(false);
  const clipGuardRef = useRef(0);
  const handledRenameTokenRef = useRef(0);
  const handledSelectTokenRef = useRef(0);

  useEffect(() => tree.onMove((from, to) => {
    setSelection((cur) => moveSelection(cur, from, to, caseInsensitive));
  }), [tree, caseInsensitive]);

  // Reconcile selection when rows change (e.g., after trashing, collapsing, or external deletes).
  useEffect(() => {
    const previous = prevRowsRef.current;
    prevRowsRef.current = rows;
    setSelection((cur) => reconcileSelection(rows, cur, previous));
  }, [rows]);

  // Honor one-shot inline rename requests for newly created items (e.g. New Board).
  useEffect(() => {
    if (!renameRequest || renameRequest.token <= handledRenameTokenRef.current) return;
    const idx = rows.findIndex((r) => r.path === renameRequest.path);
    if (idx < 0) return;
    const row = rows[idx]!;
    handledRenameTokenRef.current = renameRequest.token;
    virtualizer.scrollToIndex(idx);
    setSelection(selectSingle(row.path));
    setEditing({ mode: 'rename', path: row.path, name: row.name });
  }, [renameRequest, rows, virtualizer]);

  // Honor one-shot selection requests (e.g. highlighting an item restored by Undo Trash).
  useEffect(() => {
    if (!selectRequest || selectRequest.token <= handledSelectTokenRef.current) return;
    const idx = rows.findIndex((r) => r.path === selectRequest.path);
    if (idx < 0) return;
    handledSelectTokenRef.current = selectRequest.token;
    virtualizer.scrollToIndex(idx);
    setSelection(selectSingle(rows[idx]!.path));
  }, [selectRequest, rows, virtualizer]);

  // Wait for the virtualizer to see the new row order after a rename or a pinned-file reveal.
  useEffect(() => {
    if (focusedIndex >= 0 && document.activeElement === scrollRef.current) virtualizer.scrollToIndex(focusedIndex);
  }, [focusedIndex, virtualizer]);

  const runSequential = useCallback(
    async (commands: readonly TreeCommand[]) => {
      if (commands.length === 0) return;
      onCommandStart?.();
      focusTree();
      setError(null);
      const execute = async () => {
        let changed = false;
        try {
          for (const cmd of commands) {
            if (!(await tree.run(cmd))) break;
            changed = true;
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
        return changed;
      };
      const pending = execute();
      pendingCommand.current = pending;
      await pending;
      if (pendingCommand.current === pending) pendingCommand.current = null;
      // A closed move prompt can leave focus on the document. Respect an explicit click elsewhere.
      if (document.activeElement === document.body) focusTree();
    },
    [tree, focusTree, onCommandStart],
  );

  // A quick Undo must wait for the operation to reach Recent Operations. If the
  // user cancelled it, don't accidentally undo the preceding operation.
  const waitPending = useCallback(async () => {
    if (!pendingCommand.current) return true;
    const ok = await pendingCommand.current;
    return ok && !!scrollRef.current;
  }, []);
  useImperativeHandle(waitPendingRef, () => waitPending, [waitPending]);

  const run = useCallback(
    (command: TreeCommand) => {
      void runSequential([command]);
    },
    [runSequential],
  );

  const rowMap = useMemo(() => new Map(rows.map((r) => [r.path, r])), [rows]);
  const focusedRow = rows[focusedIndex] ?? null;
  const folderFor = (row: TreeRow | null): WsPath => (!row ? ROOT : row.kind === 'dir' ? row.path : wsDirname(row.path));

  /** Effective paths for an action: top-level deduplicated selection, or focused row. */
  const actionablePaths = useCallback(
    (preferRow?: TreeRow | null): WsPath[] => {
      if (preferRow && !selection.selected.has(preferRow.path)) return [preferRow.path];
      const base = selection.selected.size > 0 ? selection.selected : selection.focused ? [selection.focused] : preferRow ? [preferRow.path] : [];
      return topLevelPaths(base, rows, caseInsensitive);
    },
    [selection, rows, caseInsensitive],
  );

  const activateRow = (row: TreeRow, focusEditor = false) => {
    setSelection(selectSingle(row.path));
    if (row.kind === 'dir') {
      tree.toggle(row.path);
    } else {
      onOpen(row.path, focusEditor);
    }
  };

  const trashSelected = (preferRow?: TreeRow | null) => {
    const targets = actionablePaths(preferRow);
    if (targets.length === 0) return;
    void runSequential(targets.map((path) => ({ type: 'trash', path })));
  };

  const duplicateSelected = (preferRow?: TreeRow | null) => {
    const targets = actionablePaths(preferRow);
    if (targets.length === 0) return;
    void runSequential(targets.map((path) => ({ type: 'duplicate', path })));
  };

  const copyOrCut = (mode: 'copy' | 'cut', preferRow?: TreeRow | null) => {
    const now = performance.now();
    if (now - clipGuardRef.current < 16) return;
    clipGuardRef.current = now;
    const targets = actionablePaths(preferRow);
    if (targets.length === 0) return;
    setClipboard({ mode, paths: targets });
    void navigator.clipboard?.writeText(targets.join('\n')).catch(() => {});
  };

  const pasteInto = (targetDir: WsPath) => {
    const now = performance.now();
    if (now - clipGuardRef.current < 16) return;
    clipGuardRef.current = now;
    if (!clipboard || clipboard.paths.length === 0) return;
    const cmds: TreeCommand[] = [];
    for (const p of clipboard.paths) {
      if (clipboard.mode === 'cut') {
        if (p !== targetDir && wsDirname(p) !== targetDir && !wsIsWithin(targetDir, p, caseInsensitive)) {
          cmds.push({ type: 'move', path: p, newParent: targetDir });
        }
      } else {
        if (!wsIsWithin(targetDir, p, caseInsensitive)) {
          cmds.push({ type: 'copyInto', path: p, targetDir });
        }
      }
    }
    if (clipboard.mode === 'cut') setClipboard(null);
    void runSequential(cmds);
  };

  const onFocus = () => {
    if (rows.length === 0 || pointerRowRef.current) return;
    setSelection((cur) => {
      if (cur.focused && rows.some((r) => r.path === cur.focused)) return cur;
      const seed = activePath && rows.some((r) => r.path === activePath) ? activePath : rows[0]!.path;
      return selectSingle(seed);
    });
  };

  const applyStep = (targetIdx: number, shiftKey: boolean, preview = false) => {
    if (rows.length === 0) return;
    const clamped = Math.max(0, Math.min(rows.length - 1, targetIdx));
    setSelection((cur) => stepSelection(rows, cur, clamped, shiftKey, activePath));
    const target = rows[clamped]!;
    if (preview && !shiftKey && target.kind === 'file') onOpen(target.path, false, true);
  };

  const jumpToParent = (row: TreeRow | undefined) => {
    if (!row) return false;
    const parent = parentRowPath(row.path);
    if (!parent) return false;
    if (!rowMap.has(parent)) return false;
    setSelection(selectSingle(parent));
    return true;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key;
    const lower = key.toLowerCase();

    if (key === 'Tab' && !mod && !event.altKey && !event.shiftKey) {
      if (activePath && onFocusEditor) {
        event.preventDefault();
        onFocusEditor();
        return;
      }
      if (!activePath && focusedRow?.kind === 'file') {
        event.preventDefault();
        onOpen(focusedRow.path, true);
        return;
      }
    }

    const currentFocusPath = focusedRow?.path ?? (activePath && rowMap.has(activePath) ? activePath : rows[0]?.path ?? null);
    const index = focusedRow ? focusedIndex : rows.findIndex((r) => r.path === currentFocusPath);
    const row = index >= 0 ? rows[index] : undefined;

    // 1. Escape: close menu, clear clipboard cut, or collapse multi-selection to single focus.
    if (key === 'Escape') {
      if (menu) setMenu(null);
      else if (clipboard) setClipboard(null);
      else if (selection.selected.size > 1 && currentFocusPath) setSelection(selectSingle(currentFocusPath));
      else return;
      event.preventDefault();
      return;
    }

    // 2. macOS Cmd+Up (Go to Enclosing Folder) & Cmd+Down / Mod+O (Open / Dive In)
    if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && key === 'ArrowUp') {
      if (!jumpToParent(row) && rows.length > 0) applyStep(0, false);
      event.preventDefault();
      return;
    }
    if ((event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && key === 'ArrowDown') || (mod && !event.shiftKey && !event.altKey && lower === 'o')) {
      if (!row) return;
      const selectedFiles = [...selection.selected].filter((p) => rowMap.get(p)?.kind === 'file');
      if (selectedFiles.length > 1) {
        for (const f of selectedFiles) onOpenInNewTab(f);
      } else if (row.kind === 'dir') {
        if (!row.expanded) tree.toggle(row.path);
        else if (rows[index + 1] && wsDirname(rows[index + 1]!.path) === row.path) applyStep(index + 1, false);
      } else {
        onOpen(row.path, true);
      }
      event.preventDefault();
      return;
    }

    // 3. Vertical navigation & Shift range extension
    if (key === 'ArrowDown' && !mod && !event.altKey) {
      applyStep(index < 0 ? 0 : index + 1, event.shiftKey, true);
      event.preventDefault();
      return;
    }
    if (key === 'ArrowUp' && !mod && !event.altKey) {
      applyStep(index <= 0 ? 0 : index - 1, event.shiftKey, true);
      event.preventDefault();
      return;
    }
    if (key === 'Home' && !mod) {
      applyStep(0, event.shiftKey, true);
      event.preventDefault();
      return;
    }
    if (key === 'End' && !mod) {
      applyStep(rows.length - 1, event.shiftKey, true);
      event.preventDefault();
      return;
    }
    if ((key === 'PageDown' || key === 'PageUp') && !mod) {
      const pageRows = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? rowHeight * 10) / Math.max(1, rowHeight)) - 1);
      applyStep((index < 0 ? 0 : index) + (key === 'PageDown' ? pageRows : -pageRows), event.shiftKey, true);
      event.preventDefault();
      return;
    }

    // 4. Horizontal folder structure control (ArrowRight / ArrowLeft, plus Option/Alt subtree expand/collapse)
    if (key === 'ArrowRight' && !mod && !event.shiftKey) {
      if (!row) return;
      if (event.altKey) {
        const dirs = [...selection.selected].filter((p) => rowMap.get(p)?.kind === 'dir');
        const targets = dirs.length > 0 ? dirs : row.kind === 'dir' ? [row.path] : [];
        for (const d of targets) tree.expandSubtree?.(d, true);
      } else if (row.kind === 'dir') {
        if (!row.expanded) tree.toggle(row.path);
        else if (rows[index + 1] && wsIsWithin(rows[index + 1]!.path, row.path, caseInsensitive)) applyStep(index + 1, false, true);
      }
      event.preventDefault();
      return;
    }
    if (key === 'ArrowLeft' && !mod && !event.shiftKey) {
      if (!row) return;
      if (event.altKey) {
        const dirs = [...selection.selected].filter((p) => rowMap.get(p)?.kind === 'dir');
        if (dirs.length > 0) for (const d of dirs) tree.expandSubtree?.(d, false);
        else if (row.kind === 'dir') tree.expandSubtree?.(row.path, false);
        else tree.expandSubtree?.(parentRowPath(row.path) ?? ROOT, false);
      } else {
        const expandedDirs = [...selection.selected].filter((p) => {
          const r = rowMap.get(p);
          return r?.kind === 'dir' && r.expanded;
        });
        if (expandedDirs.length > 1) {
          for (const d of expandedDirs) tree.toggle(d);
        } else if (row.kind === 'dir' && row.expanded) {
          tree.toggle(row.path);
        } else {
          jumpToParent(row);
        }
      }
      event.preventDefault();
      return;
    }

    // 5. Select All (Cmd+A / Ctrl+A)
    if (mod && !event.shiftKey && !event.altKey && lower === 'a') {
      setSelection(selectAllRows(rows, currentFocusPath));
      event.preventDefault();
      return;
    }

    // 6. New File (Mod+N) & macOS Finder New Folder (Mod+Shift+N)
    if (mod && !event.altKey && lower === 'n') {
      const parent = folderFor(row ?? null);
      if (parent && rowMap.get(parent)?.expanded === false) tree.toggle(parent);
      if (event.shiftKey) setEditing({ mode: 'createFolder', parent });
      else onNewFile(parent);
      event.preventDefault();
      return;
    }

    // 7. Copy (Mod+C), Cut (Mod+X), Paste (Mod+V), Duplicate (Mod+D)
    if (mod && !event.shiftKey && !event.altKey && lower === 'c') {
      copyOrCut('copy', row ?? null);
      event.preventDefault();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && lower === 'x') {
      copyOrCut('cut', row ?? null);
      event.preventDefault();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && lower === 'v') {
      pasteInto(folderFor(row ?? null));
      event.preventDefault();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && lower === 'd') {
      duplicateSelected(row ?? null);
      event.preventDefault();
      return;
    }

    // 7b. Workspace operation Undo (Mod+Z) & Redo (Mod+Shift+Z / Ctrl+Y)
    if (mod && !event.shiftKey && !event.altKey && lower === 'z' && onUndoOperation) {
      onUndoOperation();
      event.preventDefault();
      return;
    }
    if (((mod && event.shiftKey && !event.altKey && lower === 'z') || (event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && lower === 'y')) && onRedoOperation) {
      onRedoOperation();
      event.preventDefault();
      return;
    }

    if (!row) return;

    // 8. Move to Trash: macOS Cmd+Backspace, Cmd+Delete, or Forward Delete
    if ((mod && key === 'Backspace') || key === 'Delete') {
      trashSelected(row);
      event.preventDefault();
      return;
    }

    // 9. Rename: F2, Shift+Enter, or Mod+Shift+R
    if (key === 'F2' || (key === 'Enter' && event.shiftKey && !mod) || (mod && event.shiftKey && lower === 'r')) {
      setEditing({ mode: 'rename', path: row.path, name: row.name });
      event.preventDefault();
      return;
    }

    // 10. Open / Activate: Enter (or Mod+Enter for New Tab) & Space (preview keeping tree focus)
    if (key === 'Enter' && !event.shiftKey) {
      const selectedFiles = [...selection.selected].filter((p) => rowMap.get(p)?.kind === 'file');
      if (mod) {
        const filesToOpen = selectedFiles.length > 0 ? selectedFiles : row.kind === 'file' ? [row.path] : [];
        for (const f of filesToOpen) onOpenInNewTab(f);
      } else if (selectedFiles.length > 1) {
        for (const f of selectedFiles) onOpenInNewTab(f);
      } else {
        activateRow(row, true);
      }
      event.preventDefault();
      return;
    }
    if (key === ' ' && !mod && !event.shiftKey && !event.altKey) {
      activateRow(row);
      event.preventDefault();
      return;
    }

    // 11. Type-ahead filename search
    if (!mod && !event.altKey && key.length === 1 && /\S/.test(key)) {
      const now = performance.now();
      const prev = typeAheadRef.current;
      const query = now - prev.at < behavior('treeDoubleClickMs') ? `${prev.query}${key}` : key;
      typeAheadRef.current = { query, at: now };
      const matchIdx = findRowByPrefix(rows, query, query.length === 1 ? index + 1 : Math.max(0, index));
      if (matchIdx >= 0) {
        const hit = rows[matchIdx]!;
        setSelection(selectSingle(hit.path));
      }
      event.preventDefault();
    }
  };

  const onRowClick = (e: MouseEvent, row: TreeRow) => {
    focusTree();
    if (ctrlHandledRef.current) {
      ctrlHandledRef.current = false;
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      setSelection((cur) => selectRangeTo(rows, cur, row.path, e.metaKey || e.ctrlKey, activePath));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      setSelection((cur) => toggleItemSelection(cur, row.path));
      return;
    }
    if (e.detail <= 1) activateRow(row);
  };

  const finishDrag = () => {
    ordering.current = [];
    setDropTarget(null);
    setDropPlace(null);
  };

  const canOrder = (row: TreeRow) => manualOrder && !locked && ordering.current.length > 0 &&
    !ordering.current.includes(row.path) && ordering.current.every((path) => wsDirname(path) === wsDirname(row.path) && rowMap.has(path));

  const draggedPathsFrom = (event: DragEvent): WsPath[] => {
    const multi = event.dataTransfer.getData(MULTI_DRAG_TYPE);
    if (multi) {
      const list = multi.split('\n').filter(Boolean) as WsPath[];
      if (list.length > 0) return list;
    }
    const single = event.dataTransfer.getData(DRAG_TYPE) as WsPath;
    return single ? [single] : [];
  };

  const drop = (event: DragEvent, target: WsPath) => {
    setDropTarget(null);
    setDropPlace(null);
    if (event.dataTransfer.types.includes(ORDER_DRAG) || (locked && event.dataTransfer.types.includes(DRAG_TYPE))) {
      event.preventDefault();
      finishDrag();
      return;
    }
    const paths = topLevelPaths(draggedPathsFrom(event), rows, caseInsensitive);
    event.preventDefault();
    if (paths.length === 0) {
      void importDrop(event.dataTransfer, target, true).catch((err: unknown) => setError(String(err)));
      return;
    }
    const moves: TreeCommand[] = [];
    for (const from of paths) {
      if (from && from !== target && wsDirname(from) !== target && !wsIsWithin(target, from, caseInsensitive)) {
        moves.push({ type: 'move', path: from, newParent: target });
      }
    }
    void runSequential(moves);
  };

  /** Manual order: a tree row dropped between rows moves there, into that row's folder if it came from another. */
  const dropBetween = (event: DragEvent, place: { path: WsPath; where: 'before' | 'after' }) => {
    setDropTarget(null);
    setDropPlace(null);
    event.preventDefault();
    const paths = topLevelPaths(draggedPathsFrom(event), rows, caseInsensitive).filter((p) => p !== place.path);
    if (!paths.length || !tree.reorder) return;
    const dir = wsDirname(place.path);
    const moves: TreeCommand[] = paths
      .filter((p) => wsDirname(p) !== dir && !wsIsWithin(dir, p, caseInsensitive))
      .map((p) => ({ type: 'move', path: p, newParent: dir }));
    const names = paths.filter((p) => !wsIsWithin(dir, p, caseInsensitive) || wsDirname(p) === dir).map(wsBasename);
    void runSequential(moves).then(() => tree.reorder?.(dir, names, wsBasename(place.path), place.where));
  };

  /** Where in a row a manual-order drag would land: the top or bottom edge, or null for into a folder. */
  const placeIn = (event: DragEvent, row: TreeRow): 'before' | 'after' | null => {
    const r = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - r.top) / Math.max(1, r.height);
    if (event.dataTransfer.types.includes(ORDER_DRAG) || row.kind !== 'dir') return y < 0.5 ? 'before' : 'after';
    return y < 0.25 ? 'before' : !row.expanded && y > 0.75 ? 'after' : null;
  };

  const togglePinned = (row: TreeRow | null) => {
    const targets = actionablePaths(row);
    if (!targets.length || !tree.setPinned) return;
    const pinnedKeys = new Set(pinned);
    tree.setPinned(targets, !targets.every((p) => pinnedKeys.has(p)));
  };

  const submit = (value: string) => {
    const name = value.trim();
    const e = editing;
    setEditing(null);
    focusTree();
    if (!e || !name || /[\\/]/.test(name)) return;
    if (e.mode === 'rename') {
      if (name !== e.name) run({ type: 'rename', path: e.path, newName: name });
    } else {
      run({ type: e.mode, parent: e.parent, name });
    }
  };

  const menuItems = (row: TreeRow | null) => {
    const targets = actionablePaths(row);
    const multiCount = targets.length;
    const selectedFiles = [...selection.selected].filter((p) => rowMap.get(p)?.kind === 'file');

    return [
      ...(multiCount > 1 && selectedFiles.length > 1
        ? [{ label: `Open ${selectedFiles.length} Files in Tabs`, hint: `${MOD_KEY}↩`, run: () => selectedFiles.forEach((p) => onOpenInNewTab(p)) }]
        : row?.kind === 'file'
          ? [{ label: 'Open in New Tab', hint: `${MOD_KEY}↩`, run: () => onOpenInNewTab(row.path) }]
          : []),
      ...(row && multiCount <= 1
        ? [{ label: 'Rename', hint: IS_MAC ? 'F2 / ⇧↩' : 'F2', run: () => setEditing({ mode: 'rename', path: row.path, name: row.name }) }]
        : []),
      ...(multiCount > 0
        ? [
            { label: multiCount > 1 ? `Duplicate ${multiCount} Items` : 'Duplicate', hint: `${MOD_KEY}D`, run: () => duplicateSelected(row) },
            { label: multiCount > 1 ? `Copy ${multiCount} Items` : 'Copy', hint: `${MOD_KEY}C`, run: () => copyOrCut('copy', row) },
            { label: multiCount > 1 ? `Cut ${multiCount} Items` : 'Cut', hint: `${MOD_KEY}X`, run: () => copyOrCut('cut', row) },
          ]
        : []),
      ...(clipboard
        ? [{ label: `Paste ${clipboard.paths.length} ${clipboard.paths.length === 1 ? 'Item' : 'Items'} Here`, hint: `${MOD_KEY}V`, run: () => pasteInto(folderFor(row)) }]
        : []),
      ...(multiCount > 0 && tree.setPinned
        ? [{
            label: targets.every((p) => pinned.includes(p)) ? (multiCount > 1 ? `Unpin ${multiCount} Items` : 'Unpin') : multiCount > 1 ? `Pin ${multiCount} Items to Top` : 'Pin to Top',
            hint: undefined as string | undefined,
            run: () => togglePinned(row),
          }]
        : []),
      ...(multiCount > 0
        ? [{ label: multiCount > 1 ? `Move ${multiCount} Items to Trash` : 'Move to Trash', hint: IS_MAC ? '⌘⌫' : 'Del', run: () => trashSelected(row) }]
        : []),
      ...(extraItems?.(row, targets) ?? []).map((it) => ({ ...it, hint: undefined as string | undefined })),
    ];
  };

  const cutSet = useMemo(() => new Set(clipboard?.mode === 'cut' ? clipboard.paths : []), [clipboard]);
  const items = virtualizer.getVirtualItems();

  return (
    <div className="file-tree" data-testid="file-tree" data-ready={rows.length > 0 ? 'true' : 'false'}>
      {selection.selected.size > 1 && (
        <div className="file-tree__selection-bar">
          <span>{`${selection.selected.size} selected`}</span>
          <button type="button" className="file-tree__bar-btn" onClick={() => setSelection(selection.focused ? selectSingle(selection.focused) : EMPTY_SELECTION)}>
            Clear
          </button>
        </div>
      )}
      {editing && editing.mode !== 'rename' && (
        <div className="file-tree__create">
          <span className="file-tree__create-label">
            New folder in {editing.parent || 'workspace'}
          </span>
          <NameInput initial="" onDone={submit} />
        </div>
      )}
      {error && (
        <div className="file-tree__error" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      {pinned.length > 0 && (
        <div className="file-tree__pins" role="group" aria-label="Pinned" data-testid="tree-pins">
          <div className="file-tree__pins-title">Pinned</div>
          {pinned.map((path) => {
            const kind = tree.kindOf?.(path);
            const canDrag = !locked || kind === 'file';
            const { label, tag } = fileLabel(wsBasename(path), kind === 'file' ? fileExtensions : 'inline');
            return (
              <div
                key={path}
                className={`file-tree__pin${path === activePath ? ' is-active' : ''}`}
                title={path}
                data-path={path}
                draggable={canDrag}
                onDragStart={(e) => {
                  if (!canDrag) return e.preventDefault();
                  e.dataTransfer.setData(DRAG_TYPE, path);
                  e.dataTransfer.setData(MULTI_DRAG_TYPE, path);
                }}
                onClick={(e) => {
                  if (e.detail > 1) return;
                  focusTree();
                  tree.reveal(path);
                  setSelection(selectSingle(path));
                  if (kind === 'dir') {
                    if (!tree.rows().find((row) => row.path === path)?.expanded) tree.toggle(path);
                  } else onOpen(path);
                }}
                onDoubleClick={() => kind === 'file' && onOpenInNewTab(path)}
              >
                <span className="file-tree__icon">{kind === 'dir' ? <FolderIcon /> : <FileIcon path={path} />}</span>
                <span className="file-tree__name">{label}</span>
                {tag && <span className="file-tree__tag">{tag}</span>}
                <button type="button" className="file-tree__unpin" aria-label={`Unpin ${wsBasename(path)}`} title="Unpin"
                  onClick={(e) => {
                    e.stopPropagation();
                    tree.setPinned?.([path], false);
                  }}>
                  <Icon name="pin" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div
        ref={scrollRef}
        className="file-tree__scroll"
        role="tree"
        aria-label="Workspace files"
        aria-activedescendant={!editing && items.some(({ index }) => index === focusedIndex) ? `${treeId}-${focusedIndex}` : undefined}
        aria-multiselectable="true"
        tabIndex={0}
        onPointerDown={() => {
          pointerRowRef.current = true;
          const clear = () => { pointerRowRef.current = false; };
          window.addEventListener('pointerup', clear, { once: true });
          window.addEventListener('pointercancel', clear, { once: true });
        }}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        onCopy={(e: ClipboardEvent) => {
          if (editing) return;
          e.preventDefault();
          copyOrCut('copy', focusedRow);
        }}
        onCut={(e: ClipboardEvent) => {
          if (editing) return;
          e.preventDefault();
          copyOrCut('cut', focusedRow);
        }}
        onPaste={(e: ClipboardEvent) => {
          if (editing || !clipboard) return;
          e.preventDefault();
          pasteInto(folderFor(focusedRow));
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, row: null });
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('Files')) e.dataTransfer.dropEffect = 'copy';
          setDropPlace(null);
          if (e.dataTransfer.types.includes(ORDER_DRAG) || (locked && e.dataTransfer.types.includes(DRAG_TYPE))) {
            e.dataTransfer.dropEffect = 'none';
            setDropTarget(null);
            return;
          }
          setDropTarget(ROOT);
        }}
        onDragLeave={(e) => {
          if (scrollRef.current?.contains(e.relatedTarget as Node | null)) return;
          setDropTarget(null);
          setDropPlace(null);
        }}
        onDrop={(e) => drop(e, ROOT)}
      >
        <div className="file-tree__rows" style={{ height: virtualizer.getTotalSize() }}>
          {items.map((item) => {
            const row = rows[item.index]!;
            const { label, tag } = fileLabel(row.name, row.kind === 'file' ? fileExtensions : 'inline');
            const isEditing = editing?.mode === 'rename' && editing.path === row.path;
            // The lock blocks moves at tree drop targets. Files can still link to a canvas.
            const canDrag = !isEditing && (!locked || row.kind === 'file');
            const isSelected = selection.selected.has(row.path);
            const isFocused = selection.focused === row.path;
            const isCut = cutSet.has(row.path);
            const isDropDir = dropTarget === row.path && row.kind === 'dir';
            const classes = [
              'file-tree__row',
              row.path === activePath && 'is-active',
              isSelected && 'is-selected',
              isFocused && 'is-focused',
              isCut && 'is-cut',
              isDropDir && 'is-drop-target',
              dropPlace?.path === row.path && `is-drop-${dropPlace.where}`,
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <div
                key={row.path}
                id={`${treeId}-${item.index}`}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-selected={isSelected}
                aria-expanded={row.kind === 'dir' ? row.expanded : undefined}
                className={classes}
                style={{ top: item.start, height: rowHeight, ['--depth' as string]: row.depth }}
                data-path={row.path}
                title={row.path}
                draggable={canDrag}
                onDragStart={(e) => {
                  if (!canDrag) return e.preventDefault();
                  const bundle = selection.selected.has(row.path) ? [...selection.selected] : [row.path];
                  if (!selection.selected.has(row.path)) setSelection(selectSingle(row.path));
                  e.dataTransfer.setData(DRAG_TYPE, row.path);
                  e.dataTransfer.setData(MULTI_DRAG_TYPE, bundle.join('\n'));
                }}
                onDragOver={(e) => {
                  const grip = e.dataTransfer.types.includes(ORDER_DRAG);
                  if ((grip && !canOrder(row)) || (locked && e.dataTransfer.types.includes(DRAG_TYPE))) return;
                  const where = manualOrder && (grip || e.dataTransfer.types.includes(DRAG_TYPE)) ? placeIn(e, row) : null;
                  if (where) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTarget(null);
                    setDropPlace((cur) => (cur?.path === row.path && cur.where === where ? cur : { path: row.path, where }));
                    return;
                  }
                  setDropPlace(null);
                  if (row.kind !== 'dir' && !e.dataTransfer.types.includes('Files')) return;
                  if (e.dataTransfer.types.includes('Files')) e.dataTransfer.dropEffect = 'copy';
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTarget(folderFor(row));
                }}
                onDrop={(e) => {
                  if (e.dataTransfer.types.includes(ORDER_DRAG)) {
                    e.preventDefault();
                    e.stopPropagation();
                    const where = placeIn(e, row);
                    if (where && canOrder(row)) {
                      tree.reorder?.(wsDirname(row.path), ordering.current.map(wsBasename), row.name, where);
                    }
                    finishDrag();
                    return;
                  }
                  if (locked && e.dataTransfer.types.includes(DRAG_TYPE)) return;
                  const where = manualOrder && e.dataTransfer.types.includes(DRAG_TYPE) ? placeIn(e, row) : null;
                  if (where) {
                    e.stopPropagation();
                    dropBetween(e, { path: row.path, where });
                    return;
                  }
                  if (row.kind !== 'dir' && !e.dataTransfer.types.includes('Files')) return;
                  e.stopPropagation();
                  drop(e, folderFor(row));
                }}
                onDragEnd={finishDrag}
                onClick={(e) => onRowClick(e, row)}
                onDoubleClick={(e) => {
                  if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                  if (row.kind === 'file') onOpenInNewTab(row.path);
                }}
                onContextMenu={(e) => {
                  // On macOS, Control + primary click fires contextmenu: treat it as Ctrl-toggle selection!
                  if (e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    ctrlHandledRef.current = true;
                    setSelection((cur) => toggleItemSelection(cur, row.path));
                    focusTree();
                    queueMicrotask(() => {
                      ctrlHandledRef.current = false;
                    });
                    return;
                  }
                  e.preventDefault();
                  e.stopPropagation();
                  if (!selection.selected.has(row.path)) setSelection(selectSingle(row.path));
                  else setSelection((cur) => ({ ...cur, focused: row.path }));
                  setMenu({ x: e.clientX, y: e.clientY, row });
                }}
              >
                {manualOrder && !isEditing && !locked && (
                  <span className="file-tree__grip" draggable title="Drag to reorder within this folder" aria-hidden="true"
                    onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => {
                      e.stopPropagation();
                      const selected = selection.selected.has(row.path) ? selection.selected : new Set([row.path]);
                      ordering.current = rows.filter((r) => selected.has(r.path) && wsDirname(r.path) === wsDirname(row.path)).map((r) => r.path);
                      if (!selection.selected.has(row.path)) setSelection(selectSingle(row.path));
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData(ORDER_DRAG, row.path);
                    }}>
                    <svg viewBox="0 0 12 18" fill="currentColor">
                      {[4, 9, 14].map((y) => <g key={y}><circle cx="3.5" cy={y} r="1.4" /><circle cx="8.5" cy={y} r="1.4" /></g>)}
                    </svg>
                  </span>
                )}
                {/* One icon slot for every row, so names line up at each depth; a folder's icon turns into its chevron on hover. */}
                <span
                  className={`file-tree__icon${row.kind === 'dir' ? (row.expanded ? ' is-open' : ' is-closed') : ''}`}
                  onClick={(e) => {
                    if (row.kind !== 'dir' || e.shiftKey || e.metaKey || e.ctrlKey) return;
                    e.stopPropagation();
                    focusTree();
                    setSelection((cur) => (cur.selected.has(row.path) ? { ...cur, focused: row.path } : selectSingle(row.path)));
                    tree.toggle(row.path);
                  }}
                >
                  {row.kind === 'dir' ? <><FolderIcon expanded={row.expanded === true} /><Icon name="down" /></> : <FileIcon path={row.path} />}
                </span>
                {isEditing ? <NameInput initial={editing.name} onDone={submit} /> : <>
                  <span className="file-tree__name">{label}</span>
                  {tag && <span className="file-tree__tag">{tag}</span>}
                </>}
              </div>
            );
          })}
        </div>
      </div>
      {manualOrder && (
        <button type="button" className="file-tree__lock" aria-pressed={locked} aria-label="Lock file positions"
          title={locked ? 'Unlock file positions' : 'Lock file positions'}
          onClick={() => { finishDrag(); onLockChange(!locked); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path className="file-tree__shackle" d="M7 11V7a5 5 0 0 1 10 0v4" />
            <rect x="4" y="10.5" width="16" height="11" rx="2.5" />
            <path d="M12 15v2" />
          </svg>
        </button>
      )}
      {menu && <TreeMenu x={menu.x} y={menu.y} close={() => { setMenu(null); requestAnimationFrame(() => { if (document.activeElement === document.body) focusTree(); }); }} items={menuItems(menu.row)}
        create={[
          ...creationItems(folderFor(menu.row)),
          { label: 'New Folder', hint: IS_MAC ? '⇧⌘N' : 'Ctrl+Shift+N', run: () => setEditing({ mode: 'createFolder', parent: folderFor(menu.row) }) },
        ]} />}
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
