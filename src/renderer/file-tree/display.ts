import type { AppSettings } from '../../contracts/theme-engine';

export function isHiddenPath(path: string) {
  return path.startsWith('.') || path.includes('/.');
}

export function fileLabel(name: string, mode: AppSettings['fileExtensions']) {
  const dot = name.lastIndexOf('.');
  if (!mode || mode === 'inline' || dot <= 0 || dot === name.length - 1) return { label: name, tag: null };
  return { label: name.slice(0, dot), tag: mode === 'tag' ? name.slice(dot + 1) : null };
}
