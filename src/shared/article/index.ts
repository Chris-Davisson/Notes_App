/**
 * Wiki-style articles over plain Markdown notes. A note opts in with
 * `layout: article` in its YAML frontmatter; the file stays ordinary
 * Markdown that other editors and agents read as-is. This module reads the
 * frontmatter's simple properties (Obsidian's property shapes: scalars,
 * inline `[a, b]` lists and `- item` block lists) without a YAML library.
 */

export interface ArticleProperty {
  key: string;
  /** A scalar, or the items of a list. Quotes are removed. */
  value: string | string[];
}

export interface Frontmatter {
  properties: ArticleProperty[];
  /** Offset just past the closing fence (and its line break), or 0 when there is no frontmatter. */
  end: number;
}

const FENCE = /^---[ \t]*$/;

/** The leading `---` block's properties. Nested maps and multi-line scalars are skipped. */
export function readFrontmatter(text: string): Frontmatter {
  const start = text.startsWith('﻿') ? 1 : 0;
  const lines: { text: string; end: number }[] = [];
  const re = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  re.lastIndex = start;
  for (let m = re.exec(text); m && m.index < text.length; m = re.exec(text)) {
    lines.push({ text: m[1]!, end: m.index + m[0].length });
    if (!m[2]) break;
  }
  if (!lines.length || !FENCE.test(lines[0]!.text)) return { properties: [], end: 0 };
  const close = lines.findIndex((l, i) => i > 0 && FENCE.test(l.text));
  if (close < 0) return { properties: [], end: 0 };

  const properties: ArticleProperty[] = [];
  let open: ArticleProperty | null = null;
  for (const { text: line } of lines.slice(1, close)) {
    const item = /^\s+-\s+(.*)$|^-\s+(.*)$/.exec(line);
    if (item && open) {
      const v = unquote((item[1] ?? item[2] ?? '').trim());
      if (Array.isArray(open.value)) open.value.push(v);
      else open.value = [v];
      continue;
    }
    const pair = /^([A-Za-z_][\w .-]*?)\s*:(?:\s+(.*))?$/.exec(line);
    if (!pair) {
      if (!/^\s/.test(line)) open = null;
      continue;
    }
    const raw = (pair[2] ?? '').trim();
    const prop: ArticleProperty = { key: pair[1]!, value: parseValue(raw) };
    properties.push(prop);
    // Only an empty value can continue as a `- item` block list.
    open = raw ? null : prop;
  }
  return { properties: properties.filter((p) => (Array.isArray(p.value) ? p.value.length > 0 : p.value !== '')), end: lines[close]!.end };
}

function parseValue(raw: string): string | string[] {
  if (raw.startsWith('[') && raw.endsWith(']') && !raw.startsWith('[[')) {
    return splitInline(raw.slice(1, -1)).map((v) => unquote(v.trim())).filter(Boolean);
  }
  return unquote(raw.replace(/\s+#.*$/, ''));
}

/** Splits an inline list on commas outside quotes and `[[…]]`. */
function splitInline(body: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (const ch of body) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') depth++;
    else if (ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function unquote(v: string): string {
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0] ? v.slice(1, -1) : v;
}

export function property(fm: Frontmatter, ...keys: string[]): string | string[] | undefined {
  const wanted = keys.map((k) => k.toLowerCase());
  return fm.properties.find((p) => wanted.includes(p.key.toLowerCase()))?.value;
}

const asList = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : v.split(/\s*,\s*/).filter(Boolean));
const asText = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v.join(', ') : v) || undefined;

/** True when a note asks to open as an article (`layout: article`). */
export function isArticleMarkdown(text: string): boolean {
  return asText(property(readFrontmatter(text), 'layout'))?.toLowerCase() === 'article';
}

/** Keys the article header shows itself, so the info box leaves them out. */
const HEADER_KEYS = new Set(['layout', 'title', 'aliases', 'alias', 'tags', 'tag', 'summary', 'description', 'image', 'cover', 'cssclasses', 'cssclass', 'publish']);

export interface ArticleHead {
  title?: string;
  summary?: string;
  aliases: string[];
  tags: string[];
  image?: string;
  /** Everything else, in file order, for the info box. */
  facts: ArticleProperty[];
}

export function articleHead(fm: Frontmatter): ArticleHead {
  return {
    title: asText(property(fm, 'title')),
    summary: asText(property(fm, 'summary', 'description')),
    aliases: asList(property(fm, 'aliases', 'alias')),
    tags: asList(property(fm, 'tags', 'tag')).map((t) => t.replace(/^#/, '')),
    image: asText(property(fm, 'image', 'cover')),
    facts: fm.properties.filter((p) => !HEADER_KEYS.has(p.key.toLowerCase())),
  };
}

/** `first-observed` → `First observed`. */
export function propertyLabel(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A new article's text: the property that makes it one, its title, and a starter lead and sections. */
export function articleTemplate(title: string): string {
  return [
    '---',
    'layout: article',
    'summary: ',
    'tags: []',
    '---',
    '',
    `# ${title}`,
    '',
    `**${title}** is …`,
    '',
    '## Overview',
    '',
    '',
    '## See also',
    '',
    '',
  ].join('\n');
}

/* ------------------------------------------------------- writing an article */

/** A link line for See also or Sources: the label and destination as the note should write them. */
export interface ArticleLink {
  label: string;
  href: string;
  summary?: string;
}

export interface ArticleSpec {
  title: string;
  summary?: string;
  aliases?: readonly string[];
  tags?: readonly string[];
  /** Image destination, relative to the article (as a Markdown link writes it). */
  image?: string;
  /** Info box rows, in order. */
  facts?: readonly { label: string; value: string }[];
  /** The opening paragraphs, before any section; should name the subject in bold. */
  lead: string;
  sections?: readonly { heading: string; body: string }[];
  seeAlso?: readonly ArticleLink[];
  sources?: readonly ArticleLink[];
}

/** `First observed` → `first-observed`, the property key the info box shows as `First observed`. */
export function factKey(label: string): string {
  return label.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

/** Whether a fact's key is one the article header uses itself (so it would not appear in the info box). */
export const isHeaderKey = (key: string) => HEADER_KEYS.has(key.toLowerCase());

const YAML_WORD = /^(?:true|false|yes|no|on|off|null|~|-?\d[\d._]*(?:e[+-]?\d+)?)$/i;

/** A YAML scalar: plain when that reads back as the same text, else double-quoted. */
export function yamlScalar(value: string, inList = false): string {
  const plain = value !== '' &&
    /^[\p{L}\p{N}(]/u.test(value) &&
    !/\s$/.test(value) &&
    !/: |:$| #|["\n\t\\]|^\d{4}-\d{2}-\d{2}/.test(value) &&
    !(inList && /[,[\]{}]/.test(value)) &&
    !YAML_WORD.test(value);
  return plain ? value : JSON.stringify(value);
}

const yamlList = (items: readonly string[]) => `[${items.map((i) => yamlScalar(i, true)).join(', ')}]`;
const escapeLinkLabel = (s: string) => s.replace(/[\\[\]*_`]/g, '\\$&');
const linkLine = (l: ArticleLink) => `- [${escapeLinkLabel(l.label)}](${l.href})${l.summary ? ` — ${l.summary}` : ''}`;

/**
 * A complete article note: `layout: article` and the header properties, one
 * property per info box fact, `# Title`, the lead, the sections, then
 * See also and Sources as link lists. Opens in Article view.
 */
export function articleMarkdown(spec: ArticleSpec): string {
  const fm = ['---', 'layout: article'];
  if (spec.summary) fm.push(`summary: ${yamlScalar(spec.summary)}`);
  if (spec.aliases?.length) fm.push(`aliases: ${yamlList(spec.aliases)}`);
  fm.push(`tags: ${yamlList((spec.tags ?? []).map((t) => t.replace(/^#/, '')))}`);
  if (spec.image) fm.push(`image: ${yamlScalar(spec.image)}`);
  for (const fact of spec.facts ?? []) fm.push(`${factKey(fact.label)}: ${yamlScalar(fact.value)}`);
  fm.push('---');
  const parts = [fm.join('\n'), `# ${spec.title}`, spec.lead.trim()];
  for (const s of spec.sections ?? []) parts.push(`## ${s.heading}\n\n${s.body.trim()}`);
  if (spec.seeAlso?.length) parts.push(`## See also\n\n${spec.seeAlso.map(linkLine).join('\n')}`);
  if (spec.sources?.length) parts.push(`## Sources\n\n${spec.sources.map(linkLine).join('\n')}`);
  return parts.filter(Boolean).join('\n\n') + '\n';
}
