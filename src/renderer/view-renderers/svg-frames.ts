import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { targetSuffix } from '../../shared/references/resolve';
import { wsBasename, wsDirname } from '../../shared/workspace-path';

/**
 * Require a separator (`page-01.svg`, `page_01.svg`, `page.01.svg`, `Slide 1.svg`)
 * or a purely numbered frame (`01.svg`, `1.svg`) so unrelated files like
 * `logo2025.svg` and `logo2026.svg` stay separate.
 */
function prefix(path: WsPath) {
  const name = wsBasename(path);
  if (/^\d+\.svg$/i.test(name)) {
    const dir = wsDirname(path);
    return dir ? `${dir}/` : '';
  }
  const match = /[-_. ]\d+\.svg$/i.exec(name);
  return match ? path.slice(0, path.length - match[0].length + 1) : null;
}

export function svgFrames(path: WsPath, files: () => WsPath[]): WsPath[] {
  const stem = prefix(path);
  if (stem === null) return [path];
  const frames = files().filter(p => p.startsWith(stem) && /^\d+\.svg$/i.test(p.slice(stem.length)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }) || a.localeCompare(b));
  const first = frames.indexOf(path);
  if (first < 0) return [path];
  return [...frames.slice(first), ...frames.slice(0, first)];
}

/** The first frame stays a normal Markdown image in readers that ignore the query. */
export function cycleInterval(url: string): number | null {
  const match = /^\?cycle(?:=(\d+))?$/.exec(targetSuffix(url));
  if (!match) return null;
  if (!match[1]) return behavior('svgFrameMs');
  const ms = Number(match[1]);
  return ms >= 100 && ms <= 60000 ? ms : null;
}

export function cycleEmbed(path: WsPath, ms: number): string {
  const url = path.split('/').map(segment => encodeURIComponent(segment).replaceAll('(', '%28').replaceAll(')', '%29')).join('/');
  const stem = wsBasename(path).replace(/(?:^|[-_. ])\d+\.svg$/i, '').replace(/[[\]\\\r\n]/g, ' ').trim();
  const fallback = wsBasename(wsDirname(path)).replace(/[[\]\\\r\n]/g, ' ').trim();
  const name = stem || fallback || 'SVG animation';
  return `![${name}](/${url}?cycle=${ms})`;
}
