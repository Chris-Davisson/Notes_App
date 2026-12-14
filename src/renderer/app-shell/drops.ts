import { dropSources } from '../view-renderers/image-drop';
import type { WsPath } from '../../contracts/paths';
import { TREE_DRAG_TYPE, TREE_MULTI_DRAG_TYPE } from '../../contracts/file-tree';
import { fileKindOf } from '../../shared/file-kind';
import { wsDirname } from '../../shared/workspace-path';
import type { FileTreeHandle } from '../file-tree';
import { api } from '../ipc';

export function createDropHandler(tree: FileTreeHandle, session: string, notice: (message: string) => void) {
  return async (data: DataTransfer, dir: WsPath, intoTree = false) => {
    const internal = data.getData(TREE_MULTI_DRAG_TYPE) || data.getData(TREE_DRAG_TYPE);
    if (internal) return (internal.split('\n') as WsPath[]).filter((p) => tree.kindOf(p) === 'file' && fileKindOf(p) === 'image');
    const sources = dropSources(data, intoTree);
    const paths: WsPath[] = [];
    for (const source of sources) {
      try {
        const result = await api.invoke('fs:importDrop', dir, source, session);
        if (result.warning) notice(result.warning);
        if (result.existing && intoTree && wsDirname(result.path) !== dir) {
          await tree.run({ type: 'move', path: result.path, newParent: dir });
        } else {
          paths.push(result.path);
        }
      } catch (error) {
        notice(error instanceof Error ? error.message : String(error));
      }
    }
    if (paths.length) {
      try {
        await tree.refresh();
        if (intoTree) tree.reveal(paths[0]!);
      } catch {
        notice('Files imported, but the file list could not be refreshed.');
      }
    }
    return paths;
  };
}
