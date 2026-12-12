import type { WsPath, WsPathKey } from '../../contracts/paths';

/**
 * Canonical workspace paths (VISION Clarification 4). Pure string logic, safe in
 * any process. Absolute-path conversion is only for the main process, which owns
 * the workspace root.
 */
export class WsPathError extends Error {
  constructor(message: string, readonly input: string) {
    super(`${message}: ${JSON.stringify(input)}`);
    this.name = 'WsPathError';
  }
}

export const WORKSPACE_ROOT = '' as WsPath;

const DRIVE = /^[a-zA-Z]:/;

/** Normalizes a workspace-relative path. Throws on absolute paths or paths escaping the root. */
export function toWsPath(input: string): WsPath {
  const unified = input.normalize('NFC').replace(/\\/g, '/');
  if (unified.startsWith('/') || DRIVE.test(unified)) {
    throw new WsPathError('Absolute path where a workspace path was expected', input);
  }
  const out: string[] = [];
  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) throw new WsPathError('Path escapes the workspace root', input);
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return out.join('/') as WsPath;
}

/**
 * Converts an absolute path under `root` to a WsPath. Accepts either separator.
 * Returns null when `absolute` is outside `root`.
 */
export function wsPathFromAbsolute(root: string, absolute: string, caseInsensitive: boolean): WsPath | null {
  const clean = (p: string) => p.normalize('NFC').replace(/\\/g, '/').replace(/\/+$/, '');
  const r = clean(root);
  const a = clean(absolute);
  const cmpR = caseInsensitive ? r.toLowerCase() : r;
  const cmpA = caseInsensitive ? a.toLowerCase() : a;
  if (cmpA === cmpR) return WORKSPACE_ROOT;
  if (!cmpA.startsWith(cmpR + '/')) return null;
  try {
    return toWsPath(a.slice(r.length + 1));
  } catch {
    return null;
  }
}

/** Map key for a path: case-folded when the file system is case-insensitive. */
export function wsPathKey(path: WsPath, caseInsensitive: boolean): WsPathKey {
  return (caseInsensitive ? path.toLowerCase() : path) as WsPathKey;
}

export function wsDirname(path: WsPath): WsPath {
  const i = path.lastIndexOf('/');
  return (i === -1 ? '' : path.slice(0, i)) as WsPath;
}

export function wsBasename(path: WsPath): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function wsJoin(parent: WsPath, ...segments: string[]): WsPath {
  // The root is '', which must not turn the result into '/name'.
  return toWsPath([parent, ...segments].filter((s) => s !== '').join('/'));
}

/** True when `path` equals `ancestor` or lies under it. */
export function wsIsWithin(path: WsPath, ancestor: WsPath, caseInsensitive: boolean): boolean {
  if (ancestor === '') return true;
  const p = wsPathKey(path, caseInsensitive);
  const a = wsPathKey(ancestor, caseInsensitive);
  return p === a || p.startsWith(a + '/');
}

/** `name copy.ext`, then `name copy 2.ext`, and so on, beside the original. */
export function wsDuplicateName(path: WsPath, taken: (candidate: WsPath) => boolean): WsPath {
  const name = wsBasename(path);
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const candidate = wsJoin(wsDirname(path), `${stem} copy${n === 1 ? '' : ` ${n}`}${ext}`);
    if (!taken(candidate)) return candidate;
  }
}

const UNSAFE_NAME_CHARS = /[<>:"/\\|?*]/;
const WIN_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** True when `name` is a single file or folder name safe on macOS, Linux, and Windows. */
export function isSafeFileName(name: string): boolean {
  if (!name || name === '.' || name === '..' || name.endsWith('.') || name.endsWith(' ')) return false;
  if (UNSAFE_NAME_CHARS.test(name)) return false;
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) < 32) return false;
  }
  const stem = name.split('.')[0] ?? '';
  return !WIN_RESERVED_NAME.test(stem);
}
