/**
 * Block: text-index. Folding, tokens and query parsing (Phase 6 decision 5),
 * shared by the index, the snippets and the tests.
 */

/** Any code unit above 0x7f: folding needs NFD and mark stripping only then. */
export const hasNonAscii = (s: string) => {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return true;
  return false;
};
const MARKS = /\p{M}+/gu;
const WORD = /[\p{L}\p{N}_]+/gu;
/** Longer runs are data (base64, hashes), not words anyone searches for. */
export const MAX_TERM_LENGTH = 64;

/** Lower case without accents: what both the index and a query compare. */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  return hasNonAscii(lower) ? lower.normalize('NFD').replace(MARKS, '') : lower;
}

/** Folded words of `text`, in order. */
export function words(text: string): string[] {
  return (fold(text).match(WORD) ?? []).filter((w) => w.length <= MAX_TERM_LENGTH);
}

/** Term counts of `text`, and how many words it has. */
export function termCounts(text: string): { counts: Map<string, number>; length: number } {
  const counts = new Map<string, number>();
  let length = 0;
  // Consume one token at a time. Materializing every occurrence in a large
  // file creates a second, much larger working set during the initial scan.
  const folded = fold(text);
  const token = new RegExp(WORD);
  for (let match = token.exec(folded); match; match = token.exec(folded)) {
    const w = match[0];
    if (w.length > MAX_TERM_LENGTH) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
    length++;
  }
  return { counts, length };
}

export interface ParsedQuery {
  /** Words that must match exactly (folded). */
  terms: string[];
  /** The last bare word, matched as a prefix; null when the query ends in a phrase or has no words. */
  prefix: string | null;
  /** Folded phrases that must appear as written (in order, whole words). */
  phrases: string[][];
  /** Folded folder prefixes from `in:`; a file must be under one of them. */
  folders: string[];
}

const PART = /"([^"]*)"?|(\S+)/g;

export function parseQuery(query: string): ParsedQuery {
  const terms: string[] = [];
  const phrases: string[][] = [];
  const folders: string[] = [];
  let prefix: string | null = null;
  let lastWasWord = false;
  for (const m of query.matchAll(PART)) {
    if (m[1] !== undefined) {
      const w = words(m[1]);
      if (w.length) phrases.push(w);
      lastWasWord = false;
      continue;
    }
    const part = m[2]!;
    if (/^in:/i.test(part)) {
      const folder = fold(part.slice(3)).replace(/^\/+|\/+$/g, '');
      if (folder) folders.push(folder);
      continue;
    }
    const w = words(part);
    for (const word of w) terms.push(word);
    lastWasWord = w.length > 0;
  }
  // A query that ends mid-word is still being typed: its last word is a prefix.
  if (lastWasWord && !/\s$/.test(query)) prefix = terms.pop() ?? null;
  return { terms, prefix, phrases, folders };
}

export const isEmptyQuery = (q: ParsedQuery) => q.terms.length === 0 && q.prefix === null && q.phrases.length === 0;
