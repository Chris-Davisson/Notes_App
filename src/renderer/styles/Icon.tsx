import { createContext, useContext } from 'react';
import type { AppSettings } from '../../contracts/theme-engine';

export const FileIconTheme = createContext<NonNullable<AppSettings['fileIconTheme']>>('default');

/** One stroke weight and optical box for navigation, panes and the writing toolbar. */
const paths = {
  file: 'M6 3h8l5 5v13H6z M14 3v5h5',
  note: 'M6 3h8l5 5v13H5V3z M14 3v6h5 M9 13h6 M9 17h4',
  /** Lines of text beside an info box: a wiki article. */
  article: 'M3 4h18v16H3z M6 8h6 M6 12h5 M6 16h5 M14 8h4v8h-4z',
  page: 'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5V3z M9 3v18 M3 7h4 M3 12h4 M3 17h4 M12 8h5',
  board: 'M3 5h7v7H3z M14 12h7v7h-7z M10 8h7v4 M14 16H7v-4',
  kanban: 'M3 4h18v16H3z M9 4v16 M15 4v16 M3 10h6 M15 13h6',
  sheet: 'M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11',
  code: 'm7 7-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16',
  image: 'M3 4h18v16H3z M3 17l5-5 4 4 4-5 5 6 M15 8h.1',
  folder: 'M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 9h18',
  open: 'M3 18V5a1 1 0 0 1 1-1h5l3 3h7a1 1 0 0 1 1 1v2 M3 19l3-8h16l-3 8H3z',
  nearby: 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M7 7a7 7 0 0 0 0 10 M17 7a7 7 0 0 1 0 10 M4 4a11 11 0 0 0 0 16 M20 4a11 11 0 0 1 0 16',
  pull: 'M12 3v13m-5-5 5 5 5-5 M4 16v4h16v-4',
  push: 'M12 16V3M7 8l5-5 5 5 M4 16v4h16v-4',
  sync: 'M4 10a8 8 0 0 1 14-3l2 2 M20 4v5h-5 M20 14a8 8 0 0 1-14 3l-2-2 M4 20v-5h5',
  settings: 'M10 3h4l.6 2.2 2 .9 2.1-1.1 2.1 3.5-1.7 1.8v3.4l1.7 1.8-2.1 3.5-2.1-1.1-2 .9L14 21h-4l-.6-2.2-2-.9-2.1 1.1-2.1-3.5 1.7-1.8v-3.4L3.2 8.5 5.3 5l2.1 1.1 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  down: 'm6 9 6 6 6-6',
  pin: 'M9 3h6 M10 3v6l-3 4h10l-3-4V3 M12 13v8',
  close: 'M6 6l12 12 M6 18 18 6',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4',
  hash: 'M5 9h14 M5 15h14 M10 4 8 20 M16 4l-2 16',
  history: 'M4 11a8 8 0 1 1 2.3 6.6 M4 5v6h6 M12 8v5l3 2',
  undo: 'M4 10h10a6 6 0 0 1 6 6v2 M9 5l-5 5 5 5',
  redo: 'M20 10H10a6 6 0 0 0-6 6v2 M15 5l5 5-5 5',
  sidebar: 'M3 4h18v16H3z M9 4v16',
  rightSplit: 'M3 4h18v16H3z M12 4v16',
  downSplit: 'M3 4h18v16H3z M3 12h18',
  type: 'M3 8V5h12v3 M9 5v14 M6 19h6 M14 12v-2h7v2 M17.5 10v9 M16 19h3',
  zen: 'M4 9V4h5 M15 4h5v5 M4 15v5h5 M15 20h5v-5',
  restore: 'M9 4v5H4 M15 4v5h5 M4 15h5v5 M15 20v-5h5',
  makeTask: 'M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10 M8 11l4 4 9-10',
  context: 'M8 8h12v13H8z M4 16V3h12',
  link: 'M10 13a4 4 0 0 0 6 0l4-4a4.24 4.24 0 0 0-6-6l-2 2 M14 11a4 4 0 0 0-6 0l-4 4a4.24 4.24 0 0 0 6 6l2-2',
  sideNote: 'M17 5l2-1v6 M3 9h10 M3 14h18 M3 19h12',
  bold: 'M7 4h6a4 4 0 1 1 0 8H7z M7 12h7a4 4 0 0 1 0 8H7z',
  italic: 'M10 4h9 M5 20h9 M14.5 4l-5 16',
  strike: 'M17 7C16 3 8 3 7 7c-.3 1 0 2 1 3 M3 12h18 M17 15C19 21 8 22 6 17',
  bullet: 'M4 6h.8 M4 12h.8 M4 18h.8 M10 6h10 M10 12h10 M10 18h10',
  ordered: 'M3 5l2-1v6 M3 10h4 M3 15q2-3 4 0c0 2-4 3-4 5h4 M11 7h10 M11 17h10',
  check: 'M3 5l2 2 3-4 M3 16l2 2 3-4 M12 6h9 M12 17h9',
  quote: 'M4 10h6v6q0 4-5 4 M4 10q0-5 5-6 M4 10v6h6 M14 10h6v6q0 4-5 4 M14 10q0-5 5-6 M14 10v6h6',
  rule: 'M3 12h18',
  table: 'M3 4h18v16H3z M3 10h18 M3 15h18 M9 4v16 M15 4v16',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  terminal: 'M4 6l6 6-6 6 M12 18h8',
  add: 'M3 12h18 M12 3v18',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
};

export type IconName = keyof typeof paths;

export function Icon({ name, color = false }: { name: IconName; color?: boolean }) {
  return <svg className={`ui-icon ui-icon--${name}${color ? ' ui-icon--colored' : ''}`} aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === 'bold' ? 2.8 : name === 'more' ? 3.5 : 1.75} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

/** The same icon as a DOM element, for widgets built outside React (CodeMirror). */
export function iconElement(name: IconName): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', `ui-icon ui-icon--${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

export function FolderIcon({ expanded = false }: { expanded?: boolean }) {
  const theme = useContext(FileIconTheme);
  if (theme === 'none') return null;
  return <Icon name={expanded ? 'open' : 'folder'} color={theme === 'color'} />;
}

export function FileIcon({ path }: { path: string }) {
  const theme = useContext(FileIconTheme);
  if (theme === 'none') return null;
  if (theme === 'minimal') return <Icon name="file" />;
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const name = ext === 'page' ? 'page' : ext === 'canvas' ? 'board' : ext === 'kanban' ? 'kanban'
    : /^(csv|tsv|xlsx?)$/.test(ext) ? 'sheet' : /^(png|jpe?g|gif|webp|svg)$/.test(ext) ? 'image'
      : /^(html?|tsx?|jsx?|css|json|py)$/.test(ext) ? 'code' : 'note';
  return <Icon name={name} color={theme === 'color'} />;
}
