import type { BufferStore } from '../../contracts/buffer-store';
import type { WsPath } from '../../contracts/paths';
import { sourceType } from '../../shared/references/scan';
import { rewriteCanvas, rewriteHtmlImages, rewriteMarkdown } from '../../shared/references/rewrite';
import { wsPathKey } from '../../shared/workspace-path';

/** Manual-save drafts can have new image links that the disk index has never seen. */
export function updateImageDrafts(buffers: BufferStore, from: WsPath, to: WsPath, caseInsensitive: boolean) {
  const key = wsPathKey(from, caseInsensitive);
  const relocate = (p: WsPath) => wsPathKey(p, caseInsensitive) === key ? to : null;
  for (const path of buffers.unsavedPaths()) {
    const type = sourceType(path);
    const buffer = buffers.get(path);
    if (!type || buffer?.state !== 'dirty') continue;
    const result = type === 'canvas' ? rewriteCanvas(buffer.text, relocate)
      : type === 'html' ? rewriteHtmlImages(buffer.text, path, path, relocate)
        : rewriteMarkdown(buffer.text, { oldPath: path, newPath: path, relocate, wikiTarget: () => null });
    if (result.changed) buffers.edit(path, result.text, 'user');
  }
}
