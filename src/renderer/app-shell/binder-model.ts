import type { FileStat, WsPath } from '../../contracts/paths';
import { fileKindOf } from '../../shared/file-kind';
import { extensionOf } from '../../shared/mime';
import { wsBasename, wsDirname } from '../../shared/workspace-path';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ACCENT_COUNT = 6;

export interface BinderSection {
  /** `''` for root-level Quick Notes, otherwise the top-level folder path. */
  id: WsPath;
  name: string;
  /** 1..6 matching `--color-canvas-1`..`--color-canvas-6`. */
  accent: number;
  pageCount: number;
}

export interface BinderPageItem {
  path: WsPath;
  /** Clean title without `.page` or `.md` extension. */
  title: string;
  /** Optional subtle badge for non-`.page` files (e.g. `md`, `board`, `pdf`, `img`). */
  badge: string | null;
  /** Subfolder relative to the section (`''` when directly in the section). */
  group: string;
  isNote: boolean;
}

export interface BinderSectionContents {
  /** Pages directly inside the section + grouped by relative subfolder. */
  groups: { label: string; items: BinderPageItem[] }[];
  assetCount: number;
}

/** Whether a file counts as a notebook page/note shown in the calm default page list. */
export function isNotebookPageFile(path: string): boolean {
  const kind = fileKindOf(path);
  if (kind === 'page' || kind === 'note' || kind === 'board' || kind === 'kanban') return true;
  const ext = extensionOf(path) ?? '';
  return ext === 'txt' || ext === 'docx' || ext === 'rtf';
}

/** Top-level folder (`section`) containing `path`, or `''` when at workspace root. */
export function sectionOfPath(path: WsPath | null): WsPath {
  if (!path) return '' as WsPath;
  const slash = path.indexOf('/');
  return (slash < 0 ? '' : path.slice(0, slash)) as WsPath;
}

/** Calm display title for a file inside the Binder page list. */
export function displayPageTitle(path: WsPath): string {
  const base = wsBasename(path);
  return base.replace(/\.(?:page|kanban|md|markdown)$/i, '') || base;
}

function badgeFor(path: WsPath): string | null {
  const kind = fileKindOf(path);
  if (kind === 'page') return null;
  if (kind === 'board') return 'board';
  if (kind === 'kanban') return 'kanban';
  if (kind === 'note') return 'md';
  if (kind === 'pdf') return 'pdf';
  if (kind === 'video') return 'video';
  if (kind === 'image') return 'img';
  if (kind === 'audio') return 'audio';
  if (kind === 'html') return 'web';
  const ext = extensionOf(path);
  return ext && ext.length <= 5 ? ext : null;
}

function accentForName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return (hash % ACCENT_COUNT) + 1;
}

/** Builds the Binder's section list from flat workspace entries (top-level folders + root Quick Notes). */
export function buildBinderSections(entries: readonly FileStat[]): BinderSection[] {
  const dirs = new Set<WsPath>();
  const counts = new Map<string, number>();

  for (const stat of entries) {
    if (stat.kind === 'dir') {
      if (!stat.path.includes('/')) dirs.add(stat.path);
      continue;
    }
    if (!isNotebookPageFile(stat.path)) continue;
    const sec = sectionOfPath(stat.path);
    counts.set(sec, (counts.get(sec) ?? 0) + 1);
  }

  const sections: BinderSection[] = [...dirs]
    .sort((a, b) => collator.compare(a, b))
    .map((dir) => ({
      id: dir,
      name: dir,
      accent: accentForName(dir),
      pageCount: counts.get(dir) ?? 0,
    }));

  const rootCount = counts.get('') ?? 0;
  const rootSection: BinderSection = {
    id: '' as WsPath,
    name: 'Quick Notes',
    accent: 5,
    pageCount: rootCount,
  };

  return [rootSection, ...sections];
}

/** Builds the page list (and optional asset list) for one selected Binder section. */
export function buildSectionContents(entries: readonly FileStat[], section: WsPath, showAssets: boolean): BinderSectionContents {
  const prefix = section ? `${section}/` : '';
  const items: BinderPageItem[] = [];
  let assetCount = 0;

  for (const stat of entries) {
    if (stat.kind !== 'file') continue;
    if (section === '') {
      if (stat.path.includes('/')) continue;
    } else if (!stat.path.startsWith(prefix)) {
      continue;
    }

    const isNote = isNotebookPageFile(stat.path);
    if (!isNote) {
      assetCount += 1;
      if (!showAssets) continue;
    }

    const dir = wsDirname(stat.path);
    const group = section === '' ? '' : dir === section ? '' : dir.slice(prefix.length);
    items.push({
      path: stat.path,
      title: displayPageTitle(stat.path),
      badge: badgeFor(stat.path),
      group,
      isNote,
    });
  }

  const byGroup = new Map<string, BinderPageItem[]>();
  for (const item of items) {
    let list = byGroup.get(item.group);
    if (!list) byGroup.set(item.group, (list = []));
    list.push(item);
  }

  const groupNames = [...byGroup.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : collator.compare(a, b)));
  const groups = groupNames.map((label) => ({
    label,
    items: byGroup.get(label)!.sort((a, b) => {
      if (a.isNote !== b.isNote) return a.isNote ? -1 : 1;
      return collator.compare(a.title, b.title);
    }),
  }));

  return { groups, assetCount };
}
