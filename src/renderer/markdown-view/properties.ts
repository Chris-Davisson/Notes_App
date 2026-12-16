/**
 * Block: markdown-view. The note's properties (YAML frontmatter) as a list of
 * fields the Properties form edits. Works on the lines between the `---`
 * fences and rewrites only the lines of the property that changed, so
 * comments, blank lines, key order, quoting of untouched values and anything
 * the form does not understand stay exactly as written. A value the form
 * cannot show as a field (a nested map, a `|` block) is `complex`: shown as
 * text, edited in the source.
 */
export type PropKind = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list' | 'complex';

export interface Prop {
  /** The key as shown (unquoted). */
  key: string;
  kind: PropKind;
  /** Scalar value (unquoted); for `complex`, the raw value text. */
  value: string;
  /** List items (unquoted). */
  items: string[];
  /** First and one-past-last line index of this property in the inner lines. */
  start: number;
  end: number;
}

/** Keys Obsidian treats as lists even when empty. */
const LIST_KEYS = new Set(['tags', 'aliases', 'cssclasses']);

const KEY_LINE = /^((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#:"'-][^:]*?|-[^\s:][^:]*?))[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/;
const ITEM = /^[ \t]*-(?:[ \t]+(.*?))?[ \t]*$/;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?$/;
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;

export function unquote(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\/nt])/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

const isQuoted = (s: string) => s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")));

/** A scalar written so YAML reads it back as this text (`inline`: inside `[a, b]`, where commas and brackets count). */
export function quote(value: string, inline = false): string {
  if (value === '') return '""';
  const plain =
    !(inline && /[,[\]{}]/.test(value)) &&
    !/^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/\s$/.test(value) &&
    !/: |:$| #|[\n\t]/.test(value) &&
    !/^(?:true|false|yes|no|on|off|null|~)$/i.test(value) &&
    !NUMBER.test(value) &&
    !DATE.test(value) &&
    !DATETIME.test(value);
  return plain ? value : `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** A key written so YAML reads it back. */
export function quoteKey(key: string): string {
  return /^[^\s#:"'\-[\]{},&*!|>%@`?][^:#]*$/.test(key) && !/\s$/.test(key) ? key : `"${key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Items of an inline `[a, "b, c"]` list. */
export function splitInline(inner: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (q) {
      cur += c;
      if (c === '\\' && q === '"' && i + 1 < inner.length) cur += inner[++i]!;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") {
      q = c;
      cur += c;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => unquote(s)).filter((s, i, all) => s !== '' || i < all.length - 1);
}

function scalarKind(raw: string): PropKind {
  if (isQuoted(raw)) return 'text';
  if (/^(?:true|false)$/i.test(raw)) return 'checkbox';
  if (DATE.test(raw)) return 'date';
  if (DATETIME.test(raw)) return 'datetime';
  if (NUMBER.test(raw)) return 'number';
  return 'text';
}

/** The properties in the frontmatter's inner lines (between the fences). */
export function parseProps(lines: readonly string[]): Prop[] {
  const props: Prop[] = [];
  for (let i = 0; i < lines.length; ) {
    const m = KEY_LINE.exec(lines[i]!);
    if (!m) {
      i++;
      continue;
    }
    const key = unquote(m[1]!);
    const raw = (m[2] ?? '').trim();
    const rest = isQuoted(raw) ? raw : raw.replace(/(?:^|[ \t]+)#.*$/, '');
    let end = i + 1;
    // Continuation: indented lines and `- item` lines (YAML allows them at column 0 under a key).
    while (end < lines.length && (/^[ \t]+\S/.test(lines[end]!) || ITEM.test(lines[end]!))) end++;
    const cont = lines.slice(i + 1, end);
    let prop: Prop;
    if (cont.length > 0) {
      const items = cont.map((l) => ITEM.exec(l));
      prop = rest === '' && items.every((x) => x !== null && !/^[|>]/.test(x[1] ?? '') && !/^\S+:\s/.test(x[1] ?? ''))
        ? { key, kind: 'list', value: '', items: items.map((x) => unquote(x![1] ?? '')), start: i, end }
        : { key, kind: 'complex', value: [rest, ...cont.map((l) => l.trim())].filter(Boolean).join(' '), items: [], start: i, end };
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      prop = { key, kind: 'list', value: '', items: splitInline(rest.slice(1, -1)), start: i, end };
    } else if (/^[|>{&*!]/.test(rest)) {
      prop = { key, kind: 'complex', value: rest, items: [], start: i, end };
    } else if (rest === '' && LIST_KEYS.has(key.toLowerCase())) {
      prop = { key, kind: 'list', value: '', items: [], start: i, end };
    } else {
      prop = { key, kind: scalarKind(rest), value: unquote(rest), items: [], start: i, end };
    }
    props.push(prop);
    i = end;
  }
  return props;
}

/** How the list was written: `[a, b]` on the key's line, or `- a` lines (with their indent). */
function listStyle(lines: readonly string[], prop: Prop): { inline: boolean; indent: string } {
  const first = lines.slice(prop.start + 1, prop.end).find((l) => ITEM.test(l));
  if (first) return { inline: false, indent: /^[ \t]*/.exec(first)![0] };
  // A list with items on its key's line stays `[a, b]`; an empty one (`tags:` or `tags: []`) gets `- item` lines, as Obsidian writes them.
  return { inline: prop.items.length > 0, indent: '  ' };
}

function keyText(lines: readonly string[], prop: Prop): string {
  return KEY_LINE.exec(lines[prop.start]!)?.[1] ?? quoteKey(prop.key);
}

/** The value as it was written, when it still says `value` (keeps the author's quoting). */
function writtenScalar(lines: readonly string[], prop: Prop, value: string, kind: PropKind): string {
  const old = (KEY_LINE.exec(lines[prop.start]!)?.[2] ?? '').trim();
  if (prop.end === prop.start + 1 && unquote(old) === value && old !== '' && (isQuoted(old) || kind !== 'text' || scalarKind(old) === 'text')) return old;
  if (kind === 'text') return value === '' ? '' : quote(value);
  return value;
}

function render(lines: readonly string[], prop: Prop, next: { key: string; kind: PropKind; value: string; items: string[] }): string[] {
  const key = next.key === prop.key ? keyText(lines, prop) : quoteKey(next.key);
  if (next.kind === 'complex') {
    // Only the key can change; the value lines stay as written.
    const head = lines[prop.start]!.replace(KEY_LINE.exec(lines[prop.start]!)?.[1] ?? '', key);
    return [head, ...lines.slice(prop.start + 1, prop.end)];
  }
  if (next.kind === 'list') {
    const { inline, indent } = prop.kind === 'list' ? listStyle(lines, prop) : { inline: false, indent: '  ' };
    if (!next.items.length) return [`${key}: []`];
    if (inline) return [`${key}: [${next.items.map((it) => quote(it, true)).join(', ')}]`];
    return [`${key}:`, ...next.items.map((it) => `${indent}- ${quote(it)}`)];
  }
  const v = writtenScalar(lines, prop, next.value, next.kind);
  return [v === '' ? `${key}:` : `${key}: ${v}`];
}

function replace(lines: readonly string[], prop: Prop, out: string[]): string[] {
  return [...lines.slice(0, prop.start), ...out, ...lines.slice(prop.end)];
}

export function setValue(lines: readonly string[], prop: Prop, value: string): string[] {
  return replace(lines, prop, render(lines, prop, { ...prop, value }));
}

export function setItems(lines: readonly string[], prop: Prop, items: string[]): string[] {
  return replace(lines, prop, render(lines, prop, { ...prop, kind: 'list', items }));
}

export function renameProp(lines: readonly string[], prop: Prop, key: string): string[] {
  return replace(lines, prop, render(lines, prop, { ...prop, key }));
}

export function removeProp(lines: readonly string[], prop: Prop): string[] {
  return replace(lines, prop, []);
}

/** The value a new property of each kind starts with. */
export function initialValue(kind: PropKind, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return kind === 'checkbox' ? 'false' : kind === 'number' ? '0' : kind === 'date' ? day : kind === 'datetime' ? `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}` : '';
}

/** Appends a property (after the last one, before trailing blank lines). */
export function addProp(lines: readonly string[], key: string, kind: PropKind): string[] {
  let at = lines.length;
  while (at > 0 && lines[at - 1]!.trim() === '') at--;
  const k = quoteKey(key);
  const line = kind === 'list' ? `${k}: []` : kind === 'text' ? `${k}:` : `${k}: ${initialValue(kind)}`;
  return [...lines.slice(0, at), line, ...lines.slice(at)];
}
