/** Scalar and inline-list syntax shared by note properties and the Properties form. */
export function unquote(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string;
    } catch {
      // Preserve YAML-specific escapes we do not understand.
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Find delimiters outside quotes and wikilinks. Apostrophes inside words are literal. */
function scan(raw: string, separator: ',' | '#'): number[] {
  const indices: number[] = [];
  let quote = '';
  let depth = 0;
  let atStart = true;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote && quote === "'" && raw[i + 1] === "'") i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (/\s/.test(c)) continue;
    if (atStart && (c === '"' || c === "'")) quote = c;
    else if (c === '[') depth++;
    else if (c === ']' && depth) depth--;
    else if (c === separator && !depth && (c === ',' || i === 0 || /\s/.test(raw[i - 1]!))) {
      indices.push(i);
      if (c === '#') break;
    }
    atStart = c === '[' || c === ',';
  }
  return indices;
}

export function withoutComment(raw: string): string {
  return raw.slice(0, scan(raw, '#')[0]).trimEnd();
}

export function splitInline(inner: string): string[] {
  const items: string[] = [];
  let from = 0;
  for (const end of [...scan(inner, ','), inner.length]) {
    const raw = inner.slice(from, end).trim();
    if (raw || end !== inner.length) items.push(unquote(raw));
    from = end + 1;
  }
  return items;
}
