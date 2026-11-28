import type { MdDefinition } from '../../contracts/md-bridge';
import type { WsPath } from '../../contracts/paths';
import type { WhiteboardFiles } from '../../contracts/views';
import { EXTERNAL_SCHEMES } from '../../contracts/app';
import { mediaUrl } from '../../contracts/media-protocol';
import { resolveLinkTarget, wikiKeys, wikiLookupKey } from '../../shared/references/resolve';

/** What a rich surface knows about where it sits: resolving links and images, opening targets. */
export interface RichContext {
  /** The file whose folder relative links and images resolve from (the note, or a text card's board). */
  basePath: WsPath;
  workspaceId: string;
  files: WhiteboardFiles;
  /** Reference definitions of the document as last loaded. */
  definitions(): Record<string, MdDefinition>;
  open(path: WsPath): void;
  openExternal(url: string): void;
}

/** A web or mail link goes to the system browser or mail client: main's window-open handler takes it (`EXTERNAL_SCHEMES`). */
export function openExternal(url: string): void {
  window.open(url, '_blank');
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

export type LinkTarget = { type: 'external'; url: string } | { type: 'file'; path: WsPath } | { type: 'none' };

/** Where a link's destination points. */
export function linkTarget(ctx: RichContext, href: string): LinkTarget {
  if (!href || href.startsWith('#')) return { type: 'none' };
  if (SCHEME.test(href)) {
    const scheme = href.slice(0, href.indexOf(':') + 1).toLowerCase();
    return EXTERNAL_SCHEMES.includes(scheme) ? { type: 'external', url: href } : { type: 'none' };
  }
  const path = resolveLinkTarget(ctx.basePath, href);
  return path ? { type: 'file', path } : { type: 'none' };
}

/** Opens a link's destination: a workspace file in the active pane, a web or mail link outside the app. */
export function openLink(ctx: RichContext, href: string): boolean {
  const t = linkTarget(ctx, href);
  if (t.type === 'external') ctx.openExternal(t.url);
  else if (t.type === 'file' && ctx.files.stat(t.path)) ctx.open(t.path);
  else return false;
  return true;
}

/** An image's URL for display, or null when it cannot be shown (missing, outside the workspace, remote). */
export function imageUrl(ctx: RichContext, src: string): string | null {
  const t = linkTarget(ctx, src);
  if (t.type !== 'file') return null;
  const stat = ctx.files.stat(t.path);
  return stat && stat.kind === 'file' ? mediaUrl(ctx.workspaceId, t.path, stat.mtimeMs) : null;
}

export type WikiResolution = { status: 'resolved'; path: WsPath } | { status: 'ambiguous'; paths: WsPath[] } | { status: 'broken' };

/**
 * Foreign `[[wikilinks]]` resolve by file name (VISION Clarification 7). One
 * name index per file list, rebuilt when the workspace's files change.
 */
let index: { files: WhiteboardFiles; byName: Map<string, WsPath[]>; stale: boolean; unsubscribe: () => void } | null = null;

function nameIndex(files: WhiteboardFiles): Map<string, WsPath[]> {
  if (!index || index.files !== files) {
    index?.unsubscribe();
    const entry = { files, byName: new Map<string, WsPath[]>(), stale: true, unsubscribe: () => {} };
    entry.unsubscribe = files.subscribe(() => {
      entry.stale = true;
    });
    index = entry;
  }
  if (index.stale) {
    const byName = new Map<string, WsPath[]>();
    for (const path of index.files.files()) {
      for (const key of wikiKeys(path)) {
        const list = byName.get(key);
        if (list) list.push(path);
        else byName.set(key, [path]);
      }
    }
    index.byName = byName;
    index.stale = false;
  }
  return index.byName;
}

export function resolveWiki(files: WhiteboardFiles, value: string): WikiResolution {
  const target = value.split('#')[0]!.split('|')[0]!.trim();
  let paths = nameIndex(files).get(wikiLookupKey(target)) ?? [];
  if (paths.length > 1 && target.includes('/')) {
    const tail = target.toLowerCase().replace(/^\/+/, '');
    const narrowed = paths.filter((p) => p.toLowerCase().endsWith(tail) || p.toLowerCase().endsWith(`${tail}.md`));
    if (narrowed.length) paths = narrowed;
  }
  if (paths.length === 1) return { status: 'resolved', path: paths[0]! };
  return paths.length ? { status: 'ambiguous', paths } : { status: 'broken' };
}

export const isImagePath = (path: string) => IMAGE.test(path);
