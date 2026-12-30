import { randomUUID } from 'node:crypto';
import { readdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { moveAside, readJsonFile, reportDamaged, writeJsonAtomic } from './app-data';
import { scratchLifetime as lifetime, type ScratchDraft, type ScratchPage } from '../contracts/scratch';

function blank(now: number): ScratchDraft {
  return {
    id: randomUUID(),
    body: '',
    margin: '',
    marginStart: 0,
    marginEnd: 0,
    marginScroll: 0,
    original: { kind: 'pristine' },
    activity: now,
    anchor: 0,
    head: 0,
    scroll: 0,
  };
}

interface Book {
  active: string;
  drafts: ScratchDraft[];
  width: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isBook = (value: unknown) =>
  isObject(value) &&
  Array.isArray(value.drafts) &&
  value.drafts.every((d) => isObject(d) && typeof d.body === 'string' && typeof d.margin === 'string' && isObject(d.original));

// A new mount invalidates the previous renderer's pending saves, including after reload.
export class ScratchStore {
  private tail = Promise.resolve();
  private current?: { workspace: string; lease: string; id: string; revision: number };
  constructor(
    private file: string,
    private clock = Date.now,
  ) {}

  private run<T>(task: (books: Record<string, Book>) => Promise<T>) {
    const result = this.tail.then(async () => {
      return task(await this.read());
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  /** A damaged file is set aside so Scratch can start fresh. One that is only unreadable for now stays put for Retry. */
  private async read(): Promise<Record<string, Book>> {
    const read = await readJsonFile<Record<string, Book>>(this.file);
    if (read.state === 'missing') return {};
    if (read.state === 'ok' && isObject(read.value) && Object.values(read.value).every(isBook)) return read.value;
    const backup = read.state === 'corrupt' ? read.backup : read.state === 'ok' ? await moveAside(this.file) : null;
    if (!backup) throw new Error('Could not read Scratch');
    reportDamaged({ file: this.file, backup });
    return {};
  }

  /** Files set aside hold drafts too, so they expire like the drafts did. */
  private async pruneBackups() {
    const folder = dirname(this.file);
    const prefix = basename(this.file) + '.corrupt-';
    for (const name of await readdir(folder).catch(() => [])) {
      if (!name.startsWith(prefix)) continue;
      const path = join(folder, name);
      // Setting a file aside keeps its modified time, which is the last save.
      if ((await stat(path)).mtimeMs <= this.clock() - lifetime) await unlink(path);
    }
  }

  private prune(books: Record<string, Book>, visible = this.current?.id) {
    const cutoff = this.clock() - lifetime;
    let changed = false;
    for (const book of Object.values(books)) {
      const keep = book.drafts.filter((d) => d.id === visible || d.activity > cutoff);
      if (keep.length !== book.drafts.length) {
        changed = true;
        book.drafts = keep;
        if (!keep.some((d) => d.id === book.active)) book.active = '';
      }
    }
    return changed;
  }

  cleanup(activeWorkspace?: string) {
    return this.run(async (books) => {
      if (activeWorkspace && activeWorkspace !== this.current?.workspace) this.current = undefined;
      if (this.prune(books)) await writeJsonAtomic(this.file, books, 0o600);
      await this.pruneBackups();
    });
  }

  leave(workspace: string, lease: string) {
    return this.run(async (books) => {
      if (this.current?.workspace !== workspace || this.current.lease !== lease) return;
      if (this.prune(books, '')) await writeJsonAtomic(this.file, books, 0o600);
      this.current = undefined;
    });
  }

  open(workspace: string, target?: { lease: string; id: string | null }) {
    return this.run(async (books) => {
      if (target && (target.lease !== this.current?.lease || workspace !== this.current.workspace))
        throw new Error('Scratch session ended');
      const changed = this.prune(books, '');
      const book = (books[workspace] ??= { active: '', drafts: [], width: 480 });
      const id = target ? target.id : book.active;
      const draft = book.drafts.find((d) => d.id === id) ?? blank(this.clock());
      book.active = draft.id;
      book.drafts = book.drafts.filter((d) => d.id === draft.id || d.body || d.margin || d.original.kind === 'captured');
      if (target || changed) await writeJsonAtomic(this.file, books, 0o600);
      const lease = randomUUID();
      this.current = { workspace, lease, id: draft.id, revision: 0 };
      const recent = book.drafts
        .filter((d) => d.id !== draft.id)
        .sort((a, b) => b.activity - a.activity)
        .map((d) => ({
          id: d.id,
          activity: d.activity,
          preview: d.body.trim().split(/\r?\n/, 1)[0]!.slice(0, 80) || (d.margin ? 'Margin only' : 'Cleared scratch'),
        }));
      return { lease, draft, width: book.width, recent };
    });
  }

  save(workspace: string, page: Omit<ScratchPage, 'recent'>, revision: number) {
    return this.run(async (books) => {
      const c = this.current;
      if (!c || c.workspace !== workspace || page.lease !== c.lease || c.id !== page.draft.id || revision <= c.revision)
        throw new Error('Scratch session ended');
      const other = books[workspace]?.drafts.filter((d) => d.id !== c.id) ?? [];
      books[workspace] = { active: c.id, drafts: [page.draft, ...other], width: page.width };
      await writeJsonAtomic(this.file, books, 0o600);
      c.revision = revision;
    });
  }
}
