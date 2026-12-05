import type { WsPath } from '../../contracts/paths';
import { linkText } from '../../shared/references/resolve';
import { wsBasename, wsDirname } from '../../shared/workspace-path';
import { fuzzyScore } from '../command-palette/registry';

/**
 * Block: rich-editor. The `[[` file list's ranking and the link a choice
 * writes (Phase 4 decision 11), free of ProseMirror so markdown-view's `[[`
 * completion uses the same list (Phase 8 decision 7).
 */
const MAX_SHOWN = 8;

export interface Candidate {
  path: WsPath;
  name: string;
  folder: string;
}

/** Ranked targets for a query: fuzzy score, then the surface's own folder, then shorter paths. */
export function candidates(files: readonly WsPath[], basePath: WsPath, query: string): Candidate[] {
  const home = wsDirname(basePath);
  const scored: { c: Candidate; score: number }[] = [];
  for (const path of files) {
    if (path === basePath) continue;
    const score = fuzzyScore(query, path);
    if (score === null) continue;
    const folder = wsDirname(path);
    scored.push({ c: { path, name: wsBasename(path), folder }, score: score + (folder === home ? 1 : 0) });
  }
  scored.sort((a, b) => b.score - a.score || a.c.path.length - b.c.path.length || a.c.path.localeCompare(b.c.path));
  return scored.slice(0, MAX_SHOWN).map((s) => s.c);
}

/** The link a choice writes: label is the file name without `.md`, destination relative to the surface's folder. */
export function linkFor(basePath: WsPath, target: WsPath): { label: string; href: string } {
  return { label: wsBasename(target).replace(/\.md$/i, ''), href: linkText(basePath, target, './', false) };
}
