import type { SourceRange } from '../../contracts/md-bridge';
import type { ReferenceKind } from '../../contracts/reference-index';

/**
 * Fast reference scanners for the reference index (VISION Clarification 7).
 * Parsing every note with remark at open would take far longer than the
 * `indexOnOpen` budget allows, so Markdown is scanned with a small state
 * machine instead: it skips fenced code and code spans and finds inline links
 * and images, reference definitions, and `[[wikilinks]]`. It errs toward
 * finding too much; a rewrite re-reads each affected file with md-bridge,
 * which decides exactly.
 */
export interface ScannedRef {
  kind: Exclude<ReferenceKind, 'canvasFile'>;
  /**
   * The target as md-bridge reports it: for Markdown, backslash escapes are
   * resolved and an angle-bracket destination is the text inside the brackets.
   */
  raw: string;
  /** The written text of the target, escapes included. */
  range: SourceRange;
}

/** CommonMark backslash escapes of ASCII punctuation. */
export const unescapeMarkdown = (s: string): string => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** No scheme, not `//host`, not a bare `#fragment`. */
export function isRelativeTarget(url: string): boolean {
  return url !== '' && !SCHEME.test(url) && !url.startsWith('//') && !url.startsWith('#');
}

/** `[^1]: text` is a side note, not a link target. */
const DEFINITION = /^ {0,3}\[(?!\^[^\]\s]+\]:)(?:[^\]\\\n]|\\.)+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/;
const WIKI = /!?\[\[([^\]\n]+?)\]\]/g;

/**
 * Only lines holding a `[` can hold a reference, and in prose that is a small
 * share of lines, so the scan jumps from one `[` to the next instead of
 * walking every line.
 */
export function scanMarkdown(text: string): ScannedRef[] {
  const out: ScannedRef[] = [];
  const fences = fencedRanges(text);
  let fence = 0;
  for (let at = text.indexOf('['); at >= 0; at = text.indexOf('[', at + 1)) {
    while (fence < fences.length && fences[fence]![1] <= at) fence++;
    if (fence < fences.length && fences[fence]![0] <= at) {
      at = fences[fence]![1] - 1;
      continue;
    }
    const lineStart = text.lastIndexOf('\n', at) + 1;
    let lineEnd = text.indexOf('\n', at);
    if (lineEnd < 0) lineEnd = text.length;
    scanLine(text.slice(lineStart, lineEnd), lineStart, out);
    at = lineEnd;
  }
  return out;
}

interface FenceLine {
  start: number;
  end: number;
  marker: string;
  rest: string;
}

/** Lines that start (after up to three spaces) with three or more backticks or tildes, in order. */
function fenceLines(text: string): FenceLine[] {
  const out: FenceLine[] = [];
  for (const ch of ['`', '~']) {
    const run = ch.repeat(3);
    for (let at = text.indexOf(run); at >= 0; ) {
      const lineStart = text.lastIndexOf('\n', at) + 1;
      let lineEnd = text.indexOf('\n', at);
      if (lineEnd < 0) lineEnd = text.length;
      const indent = at - lineStart;
      if (indent <= 3 && /^ *$/.test(text.slice(lineStart, at))) {
        let end = at;
        while (text[end] === ch) end++;
        out.push({ start: lineStart, end: lineEnd, marker: text.slice(at, end), rest: text.slice(end, lineEnd) });
      }
      at = text.indexOf(run, lineEnd);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** [start, end) of each fenced code block, fences included; an unclosed fence runs to the end. */
function fencedRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let open: FenceLine | null = null;
  for (const line of fenceLines(text)) {
    if (!open) open = line;
    else if (line.marker[0] === open.marker[0] && line.marker.length >= open.marker.length && !line.rest.trim()) {
      ranges.push([open.start, line.end]);
      open = null;
    }
  }
  if (open) ranges.push([open.start, text.length]);
  return ranges;
}

function scanLine(line: string, offset: number, out: ScannedRef[]) {
  // Most lines with a `[` hold no reference at all (task boxes, prose).
  if (!line.includes('](') && !line.includes('[[') && !line.includes(']:')) return;
  const code = codeSpans(line);
  const inCode = (i: number) => code.some(([s, e]) => i >= s && i < e);

  const def = DEFINITION.exec(line);
  if (def && !inCode(0)) {
    const raw = def[1] ?? def[2]!;
    const start = def.index + def[0].length - raw.length - (def[1] !== undefined ? 1 : 0);
    if (isRelativeTarget(raw)) out.push({ kind: 'mdDefinition', raw: detach(unescapeMarkdown(raw)), range: { start: offset + start, end: offset + start + raw.length } });
  }

  for (const m of line.matchAll(WIKI)) {
    if (inCode(m.index)) continue;
    const inner = m[1]!;
    const target = inner.split(/[#|]/, 1)[0]!;
    if (!target) continue;
    const start = m.index + (m[0].startsWith('!') ? 3 : 2);
    out.push({ kind: 'wikiLink', raw: detach(target), range: { start: offset + start, end: offset + start + target.length } });
  }

  for (let at = line.indexOf('](', 0); at >= 0; at = line.indexOf('](', at + 2)) {
    if (inCode(at)) continue;
    const open = openingBracket(line, at);
    if (open < 0) continue;
    let i = at + 2;
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
    let start = i;
    let end: number;
    if (line[i] === '<') {
      start = i + 1;
      end = line.indexOf('>', start);
      if (end < 0) continue;
    } else {
      let depth = 0;
      for (end = i; end < line.length; end++) {
        const c = line[end]!;
        if (c === '\\') end++;
        else if (c === '(') depth++;
        else if (c === ')' && depth-- === 0) break;
        else if (c === ' ' || c === '\t') break;
      }
    }
    const raw = line.slice(start, end);
    if (!isRelativeTarget(raw)) continue;
    out.push({ kind: line[open - 1] === '!' ? 'mdImage' : 'mdLink', raw: detach(unescapeMarkdown(raw)), range: { start: offset + start, end: offset + end } });
  }
}

/** The `[` that the `]` at `close` closes, or -1. */
function openingBracket(line: string, close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const c = line[i];
    if (line[i - 1] === '\\') continue;
    if (c === ']') depth++;
    else if (c === '[' && --depth === 0) return i;
  }
  return -1;
}

/** [start, end) of each inline code span on a line. */
function codeSpans(line: string): [number, number][] {
  const spans: [number, number][] = [];
  const re = /`+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const ticks = m[0];
    const close = line.indexOf(ticks, m.index + ticks.length);
    if (close < 0) continue;
    spans.push([m.index, close + ticks.length]);
    re.lastIndex = close + ticks.length;
  }
  return spans;
}

const ATTRIBUTE = /<[a-z][^>]*?\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const NOT_A_FILE = /^(?:data|javascript|mailto|tel|blob):/i;

/** Relative `href` and `src` values in HTML. Image moves are confirmed with an HTML parser before rewriting. */
export function scanHtml(text: string): ScannedRef[] {
  const out: ScannedRef[] = [];
  const comments = [...text.matchAll(/<!--[\s\S]*?-->/g)].map((m) => [m.index, m.index + m[0].length] as const);
  for (const m of text.matchAll(ATTRIBUTE)) {
    const raw = m[2] ?? m[3] ?? m[4] ?? '';
    if (comments.some(([s, e]) => m.index >= s && m.index < e)) continue;
    if (!isRelativeTarget(raw) || NOT_A_FILE.test(raw)) continue;
    const start = m.index + m[0].length - raw.length - (m[4] === undefined ? 1 : 0);
    out.push({ kind: 'htmlLink', raw: detach(raw), range: { start, end: start + raw.length } });
  }
  return out;
}

export type SourceType = 'markdown' | 'canvas' | 'html' | null;

/** Which scanner reads a file, by extension. */
export function sourceType(path: string): SourceType {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx' || ext === 'kanban') return 'markdown';
  if (ext === 'canvas' || ext === 'page') return 'canvas';
  if (ext === 'html' || ext === 'htm') return 'html';
  return null;
}

/**
 * A copy of `s` that does not keep the file it was cut from alive. A slice of
 * a long string can share its memory, so 30,000 link targets held by the
 * reference index would otherwise pin the text of every note it scanned.
 */
export function detach(s: string): string {
  return (' ' + s).slice(1);
}
