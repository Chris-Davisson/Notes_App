import type { CanvasDocument, CanvasNode } from '../../contracts/canvas';
import { fileKindOf } from '../../shared/file-kind';

/** Use format support instead of decoding pixels, including for animated images. */
export function isSticker(file: string, override?: unknown): boolean {
  return fileKindOf(file) === 'image' && (typeof override === 'boolean' ? override : !/\.jpe?g$/i.test(file));
}

export function stickerAction(node: CanvasNode | undefined, doc: CanvasDocument) {
  if (node?.type !== 'file' || fileKindOf(node.file) !== 'image') return null;
  const sticker = isSticker(node.file, node['x-sticker']);
  return {
    label: sticker ? 'Show image frame' : 'Use as sticker',
    run: () => doc.apply({ type: 'style', nodeIds: [node.id], patch: { 'x-sticker': !sticker } }),
  };
}
