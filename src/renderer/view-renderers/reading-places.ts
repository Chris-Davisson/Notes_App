import type { WsPath } from '../../contracts/paths';
import type { ViewMode } from '../../contracts/view-renderers';
import { fileKindOf } from '../../shared/file-kind';
import { viewRuleFor } from '../../shared/file-kind/views';
import { behavior } from '../../shared/config';
import { api } from '../ipc';

/**
 * Block: view-renderers. Where you are in a long PDF or EPUB, and the
 * bookmarks you set in it, kept per workspace in app state (not in the file).
 * A PDF place is a page; an EPUB place is a chapter and how far down it you
 * scrolled (0 to 1). Writes are gathered and saved after `readingPlacePollMs`,
 * so scrolling does not write on every frame. Places follow renames and moves.
 */
export interface ReadingSpot {
  /** PDF page, from 1. */
  page?: number;
  /** EPUB chapter index. */
  chapter?: number;
  /** Markdown block index plus the fraction scrolled through it. */
  block?: number;
  /** EPUB or Markdown: fraction of the chapter scrolled, 0 to 1. */
  scroll?: number;
}

export interface Bookmark extends ReadingSpot {
  id: string;
  label: string;
  created: number;
}

export interface Annotation {
  id: string;
  offset: number;
  quote: string;
  before?: string;
  after?: string;
  note: string;
}

export interface ReadingPlace extends ReadingSpot {
  defaultView?: ViewMode;
  annotations?: readonly Annotation[];
  bookmarks: readonly Bookmark[];
}

export const READING_KEY = 'reading.places';
const EMPTY: ReadingPlace = { bookmarks: [] };

export class ReadingPlaces {
  private places: Record<string, ReadingPlace> = {};
  private listeners = new Set<() => void>();
  private loaded = false;
  private loading: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly workspaceId: string) {}

  /** Resolves once saved places are read; safe to call often. */
  ready(): Promise<void> {
    this.loading ??= api.invoke('appState:get', this.workspaceId, READING_KEY).then((saved) => {
      this.loaded = true;
      this.places = { ...readPlaces(saved), ...this.places };
      this.emit();
    }, () => undefined);
    return this.loading;
  }

  get(path: WsPath): ReadingPlace {
    return this.places[path] ?? EMPTY;
  }

  /** Records where the reader is; a no-op when nothing changed. */
  setSpot(path: WsPath, spot: ReadingSpot): void {
    const cur = this.get(path);
    if ((spot.block === undefined || spot.block === cur.block) && (spot.page === undefined || spot.page === cur.page) && (spot.chapter === undefined || spot.chapter === cur.chapter) && (spot.scroll === undefined || spot.scroll === cur.scroll)) return;
    this.update(path, { ...cur, ...spot });
  }

  defaultView(path: WsPath): ViewMode | undefined {
    const view = this.get(path).defaultView;
    return view && fileKindOf(path) === 'note' && viewRuleFor(path).allowed.includes(view) ? view : undefined;
  }

  setDefaultView(path: WsPath, view: ViewMode | undefined): void {
    this.update(path, { ...this.get(path), defaultView: view });
    this.flush();
  }

  setAnnotations(path: WsPath, annotations: readonly Annotation[]): void {
    this.update(path, { ...this.get(path), annotations });
    this.flush();
  }

  addBookmark(path: WsPath, mark: ReadingSpot & { label: string }): void {
    const cur = this.get(path);
    const bookmark: Bookmark = { ...mark, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, created: Date.now() };
    this.update(path, { ...cur, bookmarks: [...cur.bookmarks, bookmark].sort(compareSpots) });
  }

  removeBookmark(path: WsPath, id: string): void {
    const cur = this.get(path);
    this.update(path, { ...cur, bookmarks: cur.bookmarks.filter((b) => b.id !== id) });
  }

  /** A file or folder renamed or moved: its places come along. */
  followMove(from: WsPath, to: WsPath, caseInsensitive: boolean): void {
    // A rename can precede the first reader opening in this session.
    if (!this.loaded) {
      void this.ready().then(() => {
        if (this.loaded) this.followMove(from, to, caseInsensitive);
      });
      return;
    }
    const fold = (p: string) => (caseInsensitive ? p.toLowerCase() : p);
    const f = fold(from);
    let changed = false;
    const next: Record<string, ReadingPlace> = {};
    for (const [path, place] of Object.entries(this.places)) {
      const k = fold(path);
      if (k === f || k.startsWith(`${f}/`)) {
        next[to + path.slice(from.length)] = place;
        changed = true;
      } else next[path] = place;
    }
    if (!changed) return;
    this.places = next;
    this.schedule();
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Writes now (closing a reader). */
  flush(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
    void api.invoke('appState:set', this.workspaceId, READING_KEY, this.places);
  }

  private update(path: WsPath, place: ReadingPlace): void {
    this.places = { ...this.places, [path]: place };
    this.schedule();
    this.emit();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => this.flush(), behavior('readingPlacePollMs'));
  }

  private emit(): void {
    this.listeners.forEach((l) => l());
  }
}

const stores = new Map<string, ReadingPlaces>();

/** The one store for a workspace. */
export function readingPlaces(workspaceId: string): ReadingPlaces {
  let store = stores.get(workspaceId);
  if (!store) stores.set(workspaceId, (store = new ReadingPlaces(workspaceId)));
  return store;
}

function compareSpots(a: ReadingSpot, b: ReadingSpot): number {
  return (a.page ?? 0) - (b.page ?? 0) || (a.chapter ?? 0) - (b.chapter ?? 0) || (a.scroll ?? 0) - (b.scroll ?? 0);
}

const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined);

function readSpot(v: Record<string, unknown>): ReadingSpot {
  const block = num(v.block, 0, Number.MAX_SAFE_INTEGER);
  const page = num(v.page, 1, Number.MAX_SAFE_INTEGER);
  const chapter = num(v.chapter, 0, Number.MAX_SAFE_INTEGER);
  const scroll = num(v.scroll, 0, 1);
  return { ...(block !== undefined ? { block } : {}), ...(page !== undefined ? { page: Math.round(page) } : {}), ...(chapter !== undefined ? { chapter: Math.round(chapter) } : {}), ...(scroll !== undefined ? { scroll } : {}) };
}

/** Saved places, dropping anything malformed. */
export function readPlaces(value: unknown): Record<string, ReadingPlace> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, ReadingPlace> = {};
  for (const [path, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const bookmarks = (Array.isArray(r.bookmarks) ? r.bookmarks : [])
      .filter((b): b is Record<string, unknown> => typeof b === 'object' && b !== null && typeof (b as Record<string, unknown>).id === 'string' && typeof (b as Record<string, unknown>).label === 'string')
      .map((b) => ({ ...readSpot(b), id: b.id as string, label: b.label as string, created: num(b.created, 0, Number.MAX_SAFE_INTEGER) ?? 0 }));
    const annotations = (Array.isArray(r.annotations) ? r.annotations : []).filter((a): a is Annotation =>
      a && typeof a.id === 'string' && typeof a.note === 'string' && typeof a.quote === 'string' &&
      (a.before === undefined || typeof a.before === 'string') && (a.after === undefined || typeof a.after === 'string') &&
      a.quote.length > 0 && Number.isSafeInteger(a.offset) && a.offset >= 0);
    const defaultView = typeof r.defaultView === 'string' && fileKindOf(path) === 'note'
      ? viewRuleFor(path).allowed.find(view => view === r.defaultView) : undefined;
    out[path] = { ...readSpot(r), bookmarks, ...(defaultView ? { defaultView } : {}), ...(annotations.length ? { annotations } : {}) };
  }
  return out;
}
