import type { WsPath } from '../../contracts/paths';
import { toWsPath, wsBasename, wsDirname } from '../workspace-path';

/**
 * Link targets ↔ workspace paths (VISION Clarification 7, "One On-Disk Link
 * Format"). Markdown and HTML targets are relative to the source file's folder,
 * or to the workspace root when they start with `/`; they may carry a
 * `#fragment` or `?query` and percent-encoding. `.canvas` file nodes hold plain
 * workspace paths.
 */
const SUFFIX = /[#?].*$/s;

/** The part of a target after the path: `#heading` or `?query`, or ''. */
export const targetSuffix = (raw: string): string => SUFFIX.exec(raw)?.[0] ?? '';

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The workspace path a Markdown or HTML target points at, or null when it leaves the workspace or is empty. */
export function resolveLinkTarget(source: WsPath, raw: string): WsPath | null {
  const path = decode(raw.replace(SUFFIX, ''));
  if (!path) return null;
  try {
    const dir = wsDirname(source);
    // A note at the workspace root has dir '', which must not turn the path absolute.
    const resolved = path.startsWith('/') ? toWsPath(path.slice(1)) : toWsPath(dir ? `${dir}/${path}` : path);
    return resolved === '' ? null : resolved;
  } catch {
    return null;
  }
}

/** A `.canvas` file node's path, or null. */
export function resolveCanvasTarget(raw: string): WsPath | null {
  try {
    const p = toWsPath(raw);
    return p === '' ? null : p;
  } catch {
    return null;
  }
}

/** Relative path from `fromDir` to `to`, POSIX, no leading `./`. */
export function relativePath(fromDir: WsPath, to: WsPath): string {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

/** Characters a bare Markdown destination cannot hold as is. */
const UNSAFE_BARE = /[ ()<>\t%#?]/g;

/**
 * The text to write for a link from `source` to `target`, in the style of the
 * link it replaces: root-relative stays root-relative, a `./` prefix is kept,
 * the `#`/`?` suffix is kept, and percent-encoding is applied where the
 * original used it or the destination is bare (not inside `<…>`).
 */
export function linkText(source: WsPath, target: WsPath, original: string, angle: boolean): string {
  const suffix = targetSuffix(original);
  const head = original.replace(SUFFIX, '');
  let path: string;
  if (head.startsWith('/')) path = `/${target}`;
  else {
    path = relativePath(wsDirname(source), target);
    if (head.startsWith('./') && !path.startsWith('../')) path = `./${path}`;
  }
  const encoded = /%[0-9a-f]{2}/i.test(head);
  const escape = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
  if (encoded) {
    path = path.split('/').map(encodeURIComponent).join('/');
    if (!angle) path = path.replace(/[()]/g, escape);
  } else path = path.replace(angle ? /[<>%#?]/g : UNSAFE_BARE, escape);
  return path + suffix;
}

/** Wikilink text for a target, in the style of the one it replaces (with or without folders and extension). */
export function wikiText(target: WsPath, original: string): string {
  const keepExt = /\.[^/.]+$/.test(original);
  const base = original.includes('/') ? target : (wsBasename(target) as WsPath);
  return keepExt ? base : base.replace(/\.md$/i, '');
}

/** Name keys a wikilink can match a file by: its name, and its name without `.md`. Lower-cased, as Obsidian matches. */
export function wikiKeys(path: WsPath): string[] {
  const name = wsBasename(path).toLowerCase();
  return name.endsWith('.md') ? [name, name.slice(0, -3)] : [name];
}

/** The key a wikilink target looks up: its last segment, lower-cased. */
export function wikiLookupKey(raw: string): string {
  return raw.slice(raw.lastIndexOf('/') + 1).trim().toLowerCase();
}
