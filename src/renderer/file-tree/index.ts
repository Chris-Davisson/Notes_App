import type { FileTree, TreeCommand } from '../../contracts/file-tree';
import type { NotesApi } from '../../contracts/ipc';
import type { MoveOptions, OperationResult } from '../../contracts/operation-stack';
import type { FileStat, WsPath } from '../../contracts/paths';
import type { MutationResult } from '../../contracts/write-path';
import { wsBasename, wsDirname, wsDuplicateName, wsJoin } from '../../shared/workspace-path';
import { TreeModel } from './model';

/**
 * Block: file-tree (renderer). Entries come from the scanner, then stay live
 * from watcher events. Expanded folders are remembered per workspace.
 */
export const EXPANDED_KEY = 'fileTree.expanded';

export interface FileTreeOptions {
  api: Pick<NotesApi, 'invoke' | 'on'>;
  workspaceId: string;
  caseInsensitive: boolean;
  /**
   * Asked before a rename or move: whether to rewrite references (VISION
   * Clarification 7) and which files to leave alone. Null cancels. Without
   * it, moves rewrite nothing.
   */
  confirmMove?(from: WsPath, to: WsPath): Promise<MoveOptions | null>;
  /** The tree already knows the new paths when the shell retargets its tabs. */
  afterMove?(from: WsPath, to: WsPath, rewritten: WsPath[]): void;
  onMoveRefreshError?(to: WsPath): void;
}

export type FileTreeHandle = FileTree & {
  /** Fetches entries and restores expansion. Resolves when the first rows exist. */
  load(): Promise<void>;
  has(path: WsPath): boolean;
  kindOf(path: WsPath): 'file' | 'dir' | undefined;
  /** The entry's stat as the tree last saw it; a new object only when it changed. */
  stat(path: WsPath): FileStat | undefined;
  /** Every file path in the workspace. */
  files(): WsPath[];
  /** Every file and folder stat currently known to the tree (expanded or collapsed). */
  entries(): readonly FileStat[];
  /** Starts following watcher changes; returns the stop function. Effects own the subscription. */
  connect(): () => void;
  /** Re-fetches entries after an app operation the watcher does not report (undo, restore). */
  refresh(): Promise<void>;
  /** Follow a confirmed move, including a move replayed by Undo or Redo. */
  followMove(from: WsPath, to: WsPath, rewritten?: WsPath[]): Promise<void>;
};

export class TreeCommandError extends Error {
  constructor(readonly reason: string, command: TreeCommand) {
    super(`${command.type} failed: ${reason}`);
  }
}

export function createFileTree(options: FileTreeOptions): FileTreeHandle {
  const { api, workspaceId } = options;
  const model = new TreeModel(options.caseInsensitive);
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const saveExpanded = () => void api.invoke('appState:set', workspaceId, EXPANDED_KEY, model.expandedPaths());

  let requested = 0;
  let applied = 0;
  const refresh = async () => {
    const revision = ++requested;
    const entries = await api.invoke('scanner:getEntries');
    if (revision < applied) return;
    applied = revision;
    model.setEntries(entries);
    notify();
  };

  const followMove = async (from: WsPath, to: WsPath, rewritten: WsPath[] = []) => {
    // An older listing must not put the previous name back after a move.
    applied = ++requested;
    model.move(from, to);
    options.afterMove?.(from, to, rewritten);
    saveExpanded();
    notify();
    try {
      await refresh();
    } catch {
      // The move already succeeded. Treating this as a cancelled rename
      // would hand the user's draft back to the retired path.
      options.onMoveRefreshError?.(to);
    }
  };

  const check = (result: MutationResult | OperationResult, command: TreeCommand) => {
    if (!result.ok) throw new TreeCommandError(result.reason, command);
  };

  return {
    async load() {
      const revision = ++requested;
      const [entries, expanded] = await Promise.all([api.invoke('scanner:getEntries'), api.invoke('appState:get', workspaceId, EXPANDED_KEY)]);
      if (revision < applied) return;
      applied = revision;
      model.setEntries(entries);
      if (Array.isArray(expanded)) model.setExpanded(expanded.filter((k): k is string => typeof k === 'string'));
      notify();
    },
    rows: () => model.rows(),
    has: (path) => model.get(path) !== undefined,
    kindOf: (path) => model.get(path)?.kind,
    stat: (path) => model.get(path),
    files: () => model.files(),
    entries: () => model.allEntries(),
    toggle(path) {
      model.toggle(path);
      saveExpanded();
      notify();
    },
    expandSubtree(path, open) {
      model.setSubtreeExpanded(path, open);
      saveExpanded();
      notify();
    },
    reveal(path) {
      model.reveal(path);
      saveExpanded();
      notify();
    },
    async run(command) {
      switch (command.type) {
        case 'createFile':
          check(await api.invoke('fs:createFile', wsJoin(command.parent, command.name), ''), command);
          if (command.parent) model.reveal(wsJoin(command.parent, command.name));
          break;
        case 'createFolder':
          check(await api.invoke('fs:createFolder', wsJoin(command.parent, command.name)), command);
          break;
        case 'rename':
        case 'move': {
          const to = command.type === 'rename' ? wsJoin(wsDirname(command.path), command.newName) : wsJoin(command.newParent, wsBasename(command.path));
          if (to === command.path) return false;
          const moveOptions = options.confirmMove ? await options.confirmMove(command.path, to) : { rewriteReferences: false };
          if (!moveOptions) return false;
          // An operation, so Recent Operations can undo it (VISION Clarification 8).
          const result = await api.invoke('ops:move', command.path, to, moveOptions);
          if (!result.ok) throw new TreeCommandError(result.reason, command);
          await followMove(command.path, to, result.operation.touched.slice(1));
          return true;
        }
        case 'duplicate':
          check(await api.invoke('fs:copy', command.path, wsDuplicateName(command.path, (c) => model.get(c) !== undefined)), command);
          break;
        case 'copyInto': {
          const wanted = wsJoin(command.targetDir, wsBasename(command.path));
          const dest = model.get(wanted) !== undefined ? wsDuplicateName(wanted, (c) => model.get(c) !== undefined) : wanted;
          check(await api.invoke('fs:copy', command.path, dest), command);
          if (command.targetDir) model.reveal(dest);
          break;
        }
        case 'trash':
          check(await api.invoke('fs:trash', command.path), command);
          break;
      }
      saveExpanded();
      await refresh();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: () =>
      api.on('watcher:externalChanges', (changes) => {
        model.apply(changes);
        notify();
      }),
    refresh,
    followMove,
  };
}
