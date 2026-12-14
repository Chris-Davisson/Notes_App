import type { DropSource } from '../../contracts/write-path';
import { TREE_DRAG_TYPE, TREE_MULTI_DRAG_TYPE } from '../../contracts/file-tree';
import { fileKindOf } from '../../shared/file-kind';

/** During dragover browsers expose types only, not the URL or file list. */
export function mayHaveImage(data: DataTransfer) {
  return data.types.some((t) => ['Files', 'text/html', 'text/uri-list', 'DownloadURL', TREE_DRAG_TYPE, TREE_MULTI_DRAG_TYPE].includes(t));
}

/** DataTransfer is only readable during the synchronous drop event. */
function browserImageUrl(data: DataTransfer): string | undefined {
  const html = data.getData('text/html');
  let image: string | null = null;
  if (html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    image = template.content.querySelector('img')?.getAttribute('src') ?? null;
  }
  const uri = data.getData('text/uri-list').split(/\r?\n/).find((s) => s && !s.startsWith('#'));
  const download = data.getData('DownloadURL').match(/^image\/[^:]+:[^:]*:(.+)$/i)?.[1];
  const plain = data.getData('text/plain').trim();
  const candidates = [image, download, uri, plain];
  for (const url of candidates) {
    if (!url || !/^(https?:\/\/|data:image\/)/i.test(url)) continue;
    if (image || download || /^data:image\//i.test(url) || fileKindOf(url.split(/[?#]/)[0]!) === 'image') return url;
  }
  return undefined;
}

export function dropSources(data: DataTransfer, intoTree: boolean): DropSource[] {
  const url = browserImageUrl(data);
  const files = Array.from(data.files);
  const native = files.filter((f) => intoTree || fileKindOf(f.name) === 'image' || f.type.startsWith('image/'));
  if (url && !native.some((f) => fileKindOf(f.name) === 'image')) return [{ kind: 'url', url }];
  // Never remove browser-generated downloads or source images dropped into a document.
  const move = intoTree && !url && !data.types.includes('text/html') && !data.getData('DownloadURL');
  return native.map((file) => ({ kind: 'native', file, move }));
}

export function hasImageDrop(data: DataTransfer) {
  return !!(data.files.length || data.getData(TREE_DRAG_TYPE) || data.getData(TREE_MULTI_DRAG_TYPE) || browserImageUrl(data));
}
