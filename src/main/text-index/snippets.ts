import type { SearchSnippet } from '../../contracts/text-index';
import { fold, hasNonAscii, MAX_TERM_LENGTH, words, type ParsedQuery } from './query';

/**
 * Block: text-index. Matching lines for a result (Phase 6 decision 6), and
 * the phrase check, both over the file's searchable text.
 */
const MAX_LINES = 3;
const MAX_LINE_CHARS = 200;
const LEAD_CHARS = 40;

/**
 * Folds `line` keeping, for every folded character, the index of the character
 * it came from. ASCII lines fold one to one, so they need no map.
 */
function foldWithMap(line: string): { folded: string; from: number[] | null } {
  if (!hasNonAscii(line)) return { folded: line.toLowerCase(), from: null };
  let folded = '';
  const from: number[] = [];
  for (let i = 0; i < line.length; ) {
    const cp = line.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) from.push(i);
    folded += f;
    i += ch.length;
  }
  from.push(line.length);
  return { folded, from };
}

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

/** Whole-word (or, for the prefix, word-start) matches of the query's words in one line. */
function lineMatches(line: string, q: ParsedQuery, needles: string[]): [number, number][] {
  const { folded, from: map } = foldWithMap(line);
  if (!needles.some((n) => folded.includes(n))) return [];
  const from = (i: number) => (map ? map[i]! : i);
  const ranges: [number, number][] = [];
  const find = (needle: string, wholeWord: boolean) => {
    for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + 1)) {
      let end = at + needle.length;
      if (isWordChar(folded[at - 1])) continue;
      if (wholeWord && isWordChar(folded[end])) continue;
      // A prefix match marks the whole word it starts.
      while (!wholeWord && isWordChar(folded[end])) end++;
      ranges.push([from(at), from(end)]);
    }
  };
  for (const t of q.terms) find(t, true);
  if (q.prefix) find(q.prefix, false);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** Locate the actual quoted words, including punctuation or a line break between them. */
function phraseSnippets(text: string, phrases: string[][]): SearchSnippet[] {
  const { folded, from } = foldWithMap(text);
  const map = (offset: number) => from ? from[offset]! : offset;
  const longest = phrases.reduce((length, p) => Math.max(length, p.length), 0);
  const recent: { word: string; at: number }[] = [];
  const snippets: SearchSnippet[] = [];
  const wrapped: SearchSnippet[] = [];
  let lastEnd = -1;
  for (const m of folded.matchAll(/[\p{L}\p{N}_]+/gu)) {
    if (m[0].length > MAX_TERM_LENGTH) continue;
    recent.push({ word: m[0], at: m.index });
    if (recent.length > longest) recent.shift();
    const phrase = phrases.find((p) => p.length <= recent.length && p.every((word, i) => word === recent[recent.length - p.length + i]!.word));
    if (!phrase) continue;
    const start = map(recent[recent.length - phrase.length]!.at);
    if (start <= lastEnd) continue;
    const lineStart = Math.max(text.lastIndexOf('\n', start - 1), text.lastIndexOf('\r', start - 1)) + 1;
    const end = map(m.index + m[0].length);
    lastEnd = end;
    while (lastEnd < text.length && text[lastEnd] !== '\n' && text[lastEnd] !== '\r') lastEnd++;
    const full = text.slice(lineStart, lastEnd);
    const acrossLines = /[\r\n]/.test(full);
    const group = acrossLines ? wrapped : snippets;
    if (group.length >= MAX_LINES) continue;
    const line = acrossLines ? full.replace(/\r\n?|\n/g, ' ') : full;
    group.push(cut(line, breaksBetween(text, 0, lineStart) + 1, [[start - lineStart, end - lineStart - (full.length - line.length)]]));
    if (snippets.length === MAX_LINES) break;
  }
  return snippets.length ? snippets : wrapped;
}

/** Up to three matching lines, each cut around its first match. */
export function snippetsOf(text: string, q: ParsedQuery): SearchSnippet[] {
  const out = q.phrases.length ? phraseSnippets(text, q.phrases) : [];
  const needles = [...q.terms, ...(q.prefix ? [q.prefix] : [])];
  if (!needles.length) return out;
  // ASCII text folds one to one, so the whole text can be searched at once and only candidate lines looked at.
  const folded = hasNonAscii(text) ? null : text.toLowerCase();
  let start = 0;
  let line = 1;
  while (start <= text.length && out.length < MAX_LINES) {
    if (folded) {
      let next = -1;
      for (const n of needles) {
        const at = folded.indexOf(n, start);
        if (at >= 0 && (next < 0 || at < next)) next = at;
      }
      if (next < 0) break;
      const lineStart = Math.max(text.lastIndexOf('\n', next - 1), text.lastIndexOf('\r', next - 1)) + 1;
      line += breaksBetween(text, start, lineStart);
      start = lineStart;
    }
    let end = start;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
    const ranges = lineMatches(text.slice(start, end), q, needles);
    if (ranges.length && !out.some((s) => s.line === line)) out.push(cut(text.slice(start, end), line, ranges));
    start = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
    line++;
  }
  return out;
}

/** Line breaks in `text` between `from` and `to` (CRLF, CR and LF each count once). */
function breaksBetween(text: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) n++;
  }
  return n;
}

function cut(line: string, number: number, ranges: [number, number][]): SearchSnippet {
  let start = 0;
  if (line.length > MAX_LINE_CHARS) start = Math.max(0, Math.min(ranges[0]![0] - LEAD_CHARS, line.length - MAX_LINE_CHARS));
  const end = Math.min(line.length, start + MAX_LINE_CHARS);
  return { line: number, text: line.slice(start, end), ranges: ranges.filter(([a]) => a >= start && a < end).map(([a, b]) => [a - start, Math.min(b, end) - start]) };
}

/** Whether every phrase appears in `text` as consecutive whole words. */
export function hasPhrases(text: string, phrases: readonly string[][]): boolean {
  if (!phrases.length) return true;
  const w = words(text);
  return phrases.every((p) => {
    outer: for (let i = 0; i + p.length <= w.length; i++) {
      for (let k = 0; k < p.length; k++) if (w[i + k] !== p[k]) continue outer;
      return true;
    }
    return false;
  });
}
