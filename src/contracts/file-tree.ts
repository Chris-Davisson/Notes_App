import type { EntryKind, Unsubscribe, WsPath } from './paths';

/**
 * Block: file-tree (renderer). Tree state, expansion memory per workspace,
 * virtualized flattened rows. CRUD requests go to write-path or operation-stack.
 */
/** Drag-and-drop data type a tree row carries: its WsPath. A board drops it as a file card. */
export const TREE_DRAG_TYPE = 'application/x-notes-path';
/** Multi-selection drag payload: newline-separated WsPaths when dragging several selected rows. */
export const TREE_MULTI_DRAG_TYPE = 'application/x-notes-paths';

export interface TreeRow {
  path: WsPath;
  name: string;
  kind: EntryKind;
  depth: number;
  expanded: boolean;
}

export type TreeCommand =
  | { type: 'createFile'; parent: WsPath; name: string }
  | { type: 'createFolder'; parent: WsPath; name: string }
  | { type: 'rename'; path: WsPath; newName: string }
  | { type: 'move'; path: WsPath; newParent: WsPath }
  | { type: 'copyInto'; path: WsPath; targetDir: WsPath }
  | { type: 'duplicate'; path: WsPath }
  | { type: 'trash'; path: WsPath };

export interface FileTree {
  /** Visible rows only; folders are collapsed by default. */
  rows(): readonly TreeRow[];
  toggle(path: WsPath): void;
  /** Expands or collapses a folder and every nested subfolder beneath it (`path === ''` targets the whole workspace). */
  expandSubtree?(path: WsPath, open: boolean): void;
  reveal(path: WsPath): void;
  /** False if the user canceled the operation or the destination was unchanged. */
  run(command: TreeCommand): Promise<boolean>;
  subscribe(listener: () => void): Unsubscribe;
  /** The order in force (Settings → Sort files); `'name'` when absent. */
  sortMode?(): 'name' | 'modified' | 'created' | 'manual';
  /** Manual order: puts `names` (children of `dir`) before or after its child `anchor`, and remembers it. */
  reorder?(dir: WsPath, names: readonly string[], anchor: string, where: 'before' | 'after'): void;
  /** Pinned files and folders that exist, in the order pinned. A new array only when it changes. */
  pinned?(): readonly WsPath[];
  setPinned?(paths: readonly WsPath[], pinned: boolean): void;
  /** Whether a path, shown or not, is a file or a folder. */
  kindOf?(path: WsPath): EntryKind | undefined;
}

export interface FileTreeViewProps {
  tree: FileTree;
  activePath: WsPath | null;
  /**
   * Preview in the active tab. Explicit opens such as Enter also move focus into the file.
   * `preview` marks a file shown while stepping through rows with the arrow keys: the
   * shell shows it but keeps focus, and a narrow window's drawer, on the tree.
   */
  onOpen(path: WsPath, focusEditor?: boolean, preview?: boolean): void;
  onFocusEditor?(): void;
  /** A double-click, or Open in New Tab: the file gets a tab of its own (filling the pane's blank New tab when that is the active tab). */
  onOpenInNewTab(path: WsPath): void;
}
