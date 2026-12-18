import type { ArticlePartTarget } from '../../contracts/llm';
import { readFrontmatter, yamlScalar } from '../article';
import { stripThinking } from './svg';

export type { ArticlePartTarget };

const FENCE = /^---[ \t]*$/;
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

function detectEol(text: string): '\r\n' | '\n' {
  const idx = text.indexOf('\n');
  return idx > 0 && text[idx - 1] === '\r' ? '\r\n' : '\n';
}

/** Strips inline Markdown syntax so DOM `textContent` matches raw Markdown headings and paragraphs. */
export function normalizeVisibleText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/!\[\[([^\]]+)\]\]/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/^ {0,3}(?:>+|[-+*]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Cleans plain-text scalar LLM output (e.g. article summary). */
export function cleanScalarOutput(raw: string): string {
  let s = stripThinking(raw);
  s = s.replace(/^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/, '$1').trim();
  // Drop accidental single/double outer quotes around the whole summary.
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s.replace(/\s*\n+\s*/g, ' ').trim();
}

/** Cleans Markdown block LLM output (unwrapping accidental outer ```markdown fences). */
export function cleanMarkdownOutput(raw: string): string {
  let s = stripThinking(raw);
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(s);
  if (fenced) s = fenced[1]!.trim();
  return s.trim();
}

/** Parses comma- or newline-separated tag suggestions into clean unique lowercase tags. */
export function parseTagsOutput(raw: string): string[] {
  const s = cleanScalarOutput(raw).replace(/^\[|\]$/g, '');
  const parts = s.split(/[,\n;]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const tag = part
      .replace(/^[-*•\d.)\s#]+/, '')
      .replace(/^["']|["']$/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9/_-]/g, '');
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Sets or replaces a property in YAML frontmatter (creating frontmatter if
 * absent) while preserving all other properties and the document's line endings.
 */
export function setFrontmatterField(source: string, key: string, value: string | readonly string[]): string {
  const eol = detectEol(source);
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = bom ? source.slice(1) : source;
  const normalized = text.replace(/\r\n/g, '\n');
  const formatted = Array.isArray(value)
    ? `${key}: [${value.map((v) => yamlScalar(v, true)).join(', ')}]`
    : `${key}: ${yamlScalar(value as string)}`;

  const fm = readFrontmatter(normalized);
  if (fm.end === 0) {
    const body = normalized.replace(/^\n+/, '');
    const out = `---\n${formatted}\n---\n\n${body}`;
    return bom + (eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out);
  }

  const headerPart = normalized.slice(0, fm.end);
  const rest = normalized.slice(fm.end);
  const rawLines = headerPart.split('\n');
  // Preserve trailing empty element if headerPart ended with '\n'
  const hadTrailingNewline = headerPart.endsWith('\n');
  if (hadTrailingNewline) rawLines.pop();

  // rawLines[0] is opening '---', last line is closing '---'
  const openLine = rawLines[0] ?? '---';
  const closeIdx = rawLines.length - 1;
  const closeLine = rawLines[closeIdx] ?? '---';
  const propLines = rawLines.slice(1, closeIdx);

  const wanted = key.toLowerCase();
  let startIdx = -1;
  let endIdx = -1;
  for (let i = 0; i < propLines.length; i++) {
    const line = propLines[i]!;
    const pair = /^([\p{L}\p{N}_][\p{L}\p{N}_ .-]*?)\s*:/u.exec(line);
    if (!pair) continue;
    if (pair[1]!.trim().toLowerCase() === wanted) {
      startIdx = i;
      endIdx = i + 1;
      // Consume every line of the old value: indented continuation lines (block
      // scalars, nested maps, `  - item` lists), unindented `- item` sequence
      // entries, and blank lines that sit inside such a value.
      for (let j = endIdx; j < propLines.length; j++) {
        const next = propLines[j]!;
        if (next.trim() === '') continue;
        if (!/^(?:\s|-(?:\s|$))/.test(next)) break;
        endIdx = j + 1;
      }
      break;
    }
  }

  const nextProps =
    startIdx >= 0
      ? [...propLines.slice(0, startIdx), formatted, ...propLines.slice(endIdx)]
      : [...propLines, formatted];

  const rebuiltHeader = [openLine, ...nextProps, closeLine].join('\n') + (hadTrailingNewline ? '\n' : '');
  const out = rebuiltHeader + rest;
  return bom + (eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out);
}

interface HeadingPos {
  line: number;
  depth: number;
  normalized: string;
}

interface BlockSpan {
  start: number;
  end: number; // inclusive line index
  normalized: string;
}

/** Splits lines in `[from, to)` into contiguous non-blank blocks (respecting fenced code blocks). */
function collectBlocks(lines: readonly string[], from: number, to: number): BlockSpan[] {
  const blocks: BlockSpan[] = [];
  let i = from;
  while (i < to) {
    while (i < to && lines[i]!.trim() === '') i++;
    if (i >= to) break;
    const start = i;
    let fence: string | null = null;
    while (i < to) {
      const line = lines[i]!;
      const fm = CODE_FENCE.exec(line);
      if (fm) {
        const marker = fm[1]![0]!;
        if (!fence) fence = marker;
        else if (fence === marker) fence = null;
      }
      if (!fence && line.trim() === '') break;
      i++;
    }
    const end = i - 1;
    const normalized = normalizeVisibleText(lines.slice(start, end + 1).join(' '));
    blocks.push({ start, end, normalized });
  }
  return blocks;
}

function matchBlockIndex(blocks: readonly BlockSpan[], blockText: string): number {
  const needle = normalizeVisibleText(blockText);
  if (!needle) return -1;
  // Exact match first.
  const exact = blocks.findIndex((b) => b.normalized === needle);
  if (exact >= 0) return exact;
  // Substring containment (e.g. clicking a list item or sentence inside a block).
  const contains = blocks.findIndex((b) => b.normalized.includes(needle) || needle.includes(b.normalized));
  if (contains >= 0) return contains;
  // Prefix fallback for long paragraphs.
  const prefix = needle.slice(0, 40);
  if (prefix.length >= 12) {
    const partial = blocks.findIndex((b) => b.normalized.includes(prefix));
    if (partial >= 0) return partial;
  }
  return -1;
}

function insertLinesAt(lines: string[], afterLine: number, snippet: string): string[] {
  const insertLines = snippet.trim().split('\n');
  const before = lines.slice(0, afterLine + 1);
  const after = lines.slice(afterLine + 1);
  while (before.length > 0 && before[before.length - 1]!.trim() === '') before.pop();
  while (after.length > 0 && after[0]!.trim() === '') after.shift();
  const out: string[] = [];
  if (before.length > 0) out.push(...before, '');
  out.push(...insertLines);
  if (after.length > 0) out.push('', ...after);
  return out;
}

/**
 * Inserts a Markdown snippet (such as an SVG image embed or drafted callout)
 * directly into the targeted part of an article note while preserving YAML
 * frontmatter and line endings.
 */
export function insertIntoArticlePart(source: string, target: ArticlePartTarget, snippet: string): string {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return source;
  const eol = detectEol(source);
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = bom ? source.slice(1) : source;
  const normalized = text.replace(/\r\n/g, '\n');

  const fm = readFrontmatter(normalized);
  const frontmatterText = normalized.slice(0, fm.end);
  const bodyText = normalized.slice(fm.end);
  const hadTrailingNewline = normalized.endsWith('\n') || normalized.length === 0;
  const bodyLines = bodyText.replace(/\n$/, '').split('\n');
  if (bodyLines.length === 1 && bodyLines[0] === '') bodyLines.length = 0;

  // Scan all ATX headings outside fenced code blocks.
  const headings: HeadingPos[] = [];
  let fence: string | null = null;
  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i]!;
    const cf = CODE_FENCE.exec(line);
    if (cf) {
      const ch = cf[1]![0]!;
      if (!fence) fence = ch;
      else if (fence === ch) fence = null;
      continue;
    }
    if (fence) continue;
    const hm = ATX_HEADING.exec(line);
    if (hm) {
      headings.push({ line: i, depth: hm[1]!.length, normalized: normalizeVisibleText(hm[2]!) });
    }
  }

  // `buildArticle` treats a leading H1 at the very top of the body as the page title.
  const firstNonBlank = bodyLines.findIndex((l) => l.trim() !== '');
  const titleHeadingIdx =
    firstNonBlank >= 0 && headings[0]?.line === firstNonBlank && headings[0]!.depth === 1 ? 0 : -1;
  const sectionHeadings = titleHeadingIdx === 0 ? headings.slice(1) : headings;

  let insertAfter = bodyLines.length - 1;

  if (target.kind === 'section' && target.sectionHeading) {
    const wanted = normalizeVisibleText(target.sectionHeading);
    const occurrence = target.headingOccurrence ?? 0;
    let seen = 0;
    let matchedIdx = -1;
    for (let i = 0; i < sectionHeadings.length; i++) {
      if (sectionHeadings[i]!.normalized === wanted) {
        if (seen === occurrence) {
          matchedIdx = i;
          break;
        }
        seen++;
      }
    }
    if (matchedIdx < 0) {
      matchedIdx = sectionHeadings.findIndex((h) => h.normalized === wanted);
    }

    if (matchedIdx >= 0) {
      const h = sectionHeadings[matchedIdx]!;
      const sectionEnd = sectionHeadings[matchedIdx + 1]?.line ?? bodyLines.length;
      if (target.clickedHeading || !target.blockText) {
        insertAfter = h.line;
      } else {
        const blocks = collectBlocks(bodyLines, h.line + 1, sectionEnd);
        const hit = matchBlockIndex(blocks, target.blockText);
        insertAfter = hit >= 0 ? blocks[hit]!.end : h.line;
      }
    }
  } else {
    // Lead (or infobox fallback for non-image markdown tasks): spans from after title H1 to first section heading.
    const leadStart = titleHeadingIdx === 0 ? headings[0]!.line + 1 : 0;
    const leadEnd = sectionHeadings[0]?.line ?? bodyLines.length;
    const blocks = collectBlocks(bodyLines, leadStart, leadEnd);
    if (target.blockText) {
      const hit = matchBlockIndex(blocks, target.blockText);
      insertAfter = hit >= 0 ? blocks[hit]!.end : blocks.length > 0 ? blocks[blocks.length - 1]!.end : leadStart - 1;
    } else if (blocks.length > 0) {
      insertAfter = blocks[blocks.length - 1]!.end;
    } else {
      insertAfter = leadStart - 1;
    }
  }

  const nextBodyLines = insertLinesAt(bodyLines, insertAfter, cleanSnippet);
  let nextBody = nextBodyLines.join('\n');
  if (frontmatterText && nextBody && !frontmatterText.endsWith('\n\n') && !nextBody.startsWith('\n')) {
    nextBody = '\n' + nextBody;
  }
  const combined = frontmatterText + nextBody + (hadTrailingNewline ? '\n' : '');
  return bom + (eol === '\r\n' ? combined.replace(/\n/g, '\r\n') : combined);
}

/** Formats a relative filename for Markdown image syntax (wrapping with `<>` if spaces/parens exist). */
export function markdownImageLink(alt: string, href: string): string {
  const safeAlt = alt.replace(/[\r\n[\]]/g, ' ').trim();
  const dest = /[\s()]/.test(href) ? `<${href}>` : href;
  return `![${safeAlt}](${dest})`;
}

/** True when `source` has a leading YAML frontmatter fence (`---`). */
export function hasFrontmatterFence(source: string): boolean {
  const first = source.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  return FENCE.test(first);
}
