import type { WsPath } from '../../contracts/paths';
import { behavior } from '../../shared/config';
import { targetSuffix } from '../../shared/references/resolve';
import { wsBasename } from '../../shared/workspace-path';

/** Require a separator so, for example, logo2025 and logo2026 stay unrelated. */
function prefix(path: WsPath) {
  const match = /[-_.]\d+\.svg$/i.exec(wsBasename(path));
  return match ? path.slice(0, path.length - match[0].length + 1) : null;
}

export function svgFrames(path: WsPath, files: () => WsPath[]): WsPath[] {
  const stem = prefix(path);
  if (!stem) return [path];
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
  const name = wsBasename(path).replace(/[-_.]\d+\.svg$/i, '').replace(/[[\]\\\r\n]/g, ' ');
  return `![${name}](/${url}?cycle=${ms})`;
}
