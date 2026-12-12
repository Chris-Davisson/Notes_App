import { detach } from '../../shared/references/scan';
import { termCounts, words, type ParsedQuery, fold } from './query';

/**
 * Block: text-index. The inverted index (Phase 6 decisions 1, 2): term →
 * sorted postings of (document, count), ranked by BM25, with the file's path
 * words weighted above its text. Written here rather than taken from a library:
 * MiniSearch built the bench workspace's index in 27 s on the VM against 6 s
 * for this, most of it on per-token features (fuzzy matching, stored fields,
 * a radix tree per insert) this app does not use.
 */

/** A path word counts this many times a body word (file names rank first, decision 3). */
const NAME_WEIGHT = 3;
const K1 = 1.2;
const B = 0.75;
/** A prefix expands to at most this many terms, the most common first. */
const MAX_PREFIX_TERMS = 64;

interface Doc {
  path: string;
  key: string;
  length: number;
  terms: Uint32Array;
}

export interface Candidate {
  path: string;
  score: number;
}

export class SearchIndex {
  private readonly termIds = new Map<string, number>();
  private readonly termText: string[] = [];
  private readonly postingDocs: number[][] = [];
  private readonly postingCounts: number[][] = [];
  private readonly docs: (Doc | undefined)[] = [];
  private readonly byKey = new Map<string, number>();
  private sortedTerms: string[] | null = null;
  private totalLength = 0;
  private live = 0;

  constructor(private readonly keyOf: (path: string) => string = (p) => p) {}

  get size(): number {
    return this.live;
  }

  has(path: string): boolean {
    return this.byKey.has(this.keyOf(path));
  }

  paths(): string[] {
    return this.docs.flatMap((d) => (d ? [d.path] : []));
  }

  /** Adds or replaces a file: its path words and its searchable text. */
  set(path: string, text: string): void {
    this.remove(path);
    const { counts, length } = termCounts(text);
    for (const w of words(path)) counts.set(w, (counts.get(w) ?? 0) + NAME_WEIGHT);
    const id = this.docs.length;
    const terms = new Uint32Array(counts.size);
    let i = 0;
    for (const [term, count] of counts) {
      let t = this.termIds.get(term);
      if (t === undefined) {
        t = this.termText.length;
        // A retained token must not pin an entire folded note in the worker.
        const word = detach(term);
        this.termIds.set(word, t);
        this.termText.push(word);
        this.postingDocs.push([]);
        this.postingCounts.push([]);
        this.sortedTerms = null;
      }
      // Ids only grow, so appending keeps every posting list sorted.
      this.postingDocs[t]!.push(id);
      this.postingCounts[t]!.push(count);
      terms[i++] = t;
    }
    const key = this.keyOf(path);
    this.docs.push({ path, key, length, terms });
    this.byKey.set(key, id);
    this.totalLength += length;
    this.live++;
  }

  remove(path: string): boolean {
    const key = this.keyOf(path);
    const id = this.byKey.get(key);
    if (id === undefined) return false;
    const doc = this.docs[id]!;
    for (const t of doc.terms) {
      const ds = this.postingDocs[t]!;
      const at = lowerBound(ds, id);
      if (ds[at] === id) {
        ds.splice(at, 1);
        this.postingCounts[t]!.splice(at, 1);
      }
    }
    this.docs[id] = undefined;
    this.byKey.delete(key);
    this.totalLength -= doc.length;
    this.live--;
    return true;
  }

  /** Removes every file under a folder (a folder deleted or moved away). */
  removeUnder(folder: string): string[] {
    const prefix = `${this.keyOf(folder)}/`;
    const gone = [...this.byKey.keys()].filter((k) => k.startsWith(prefix)).map((k) => this.docs[this.byKey.get(k)!]!.path);
    for (const p of gone) this.remove(p);
    return gone;
  }

  /**
   * Files matching every term and the prefix, best first. Phrases are checked
   * by the caller against the files' text; here their words count as terms.
   */
  search(q: ParsedQuery): Candidate[] {
    const exact = [...q.terms, ...q.phrases.flat()];
    const lists: { docs: number[]; counts: number[] }[][] = [];
    for (const term of new Set(exact)) {
      const t = this.termIds.get(term);
      if (t === undefined) return [];
      lists.push([{ docs: this.postingDocs[t]!, counts: this.postingCounts[t]! }]);
    }
    if (q.prefix !== null) {
      const expansions = this.expand(q.prefix);
      if (expansions.length === 0) return [];
      lists.push(expansions.map((t) => ({ docs: this.postingDocs[t]!, counts: this.postingCounts[t]! })));
    }
    if (lists.length === 0) return [];
    const n = this.live;
    const avg = n ? this.totalLength / n || 1 : 1;
    // Each requirement: doc → best score among its alternatives (one, or a prefix's expansions).
    const scored = lists.map((alternatives) => {
      const best = new Map<number, number>();
      for (const { docs, counts } of alternatives) {
        const idf = Math.log(1 + (n - docs.length + 0.5) / (docs.length + 0.5));
        for (let i = 0; i < docs.length; i++) {
          const d = docs[i]!;
          const len = this.docs[d]!.length;
          const tf = counts[i]!;
          const s = (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * len) / avg));
          if (s > (best.get(d) ?? 0)) best.set(d, s);
        }
      }
      return best;
    });
    scored.sort((a, b) => a.size - b.size);
    const folders = q.folders.map((f) => `${f}/`);
    const out: Candidate[] = [];
    outer: for (const [d, first] of scored[0]!) {
      let score = first;
      for (let i = 1; i < scored.length; i++) {
        const s = scored[i]!.get(d);
        if (s === undefined) continue outer;
        score += s;
      }
      const doc = this.docs[d]!;
      if (folders.length && !folders.some((f) => fold(doc.path).startsWith(f))) continue;
      out.push({ path: doc.path, score });
    }
    return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  }

  /** Term ids starting with `prefix`, the most common first. */
  private expand(prefix: string): number[] {
    // Terms can become live again without a new id. Filter inactive ids at lookup.
    if (!this.sortedTerms) this.sortedTerms = this.termText.slice().sort();
    const sorted = this.sortedTerms;
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < prefix) lo = mid + 1;
      else hi = mid;
    }
    const ids: number[] = [];
    for (let i = lo; i < sorted.length && sorted[i]!.startsWith(prefix); i++) {
      const t = this.termIds.get(sorted[i]!)!;
      if (this.postingDocs[t]!.length) ids.push(t);
    }
    const exact = this.termIds.get(prefix);
    return ids.sort((a, b) => Number(b === exact) - Number(a === exact) || this.postingDocs[b]!.length - this.postingDocs[a]!.length).slice(0, MAX_PREFIX_TERMS);
  }

  /** Every (term, path, count) the index holds, sorted: two indexes over the same files compare equal (the drift test). */
  dump(): string[] {
    const out: string[] = [];
    this.termText.forEach((term, t) => {
      const ds = this.postingDocs[t]!;
      const cs = this.postingCounts[t]!;
      for (let i = 0; i < ds.length; i++) out.push(`${term}\t${this.docs[ds[i]!]!.key}\t${cs[i]}`);
    });
    return out.sort();
  }
}

function lowerBound(a: number[], x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
