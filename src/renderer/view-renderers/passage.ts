import { readFrontmatter } from '../../shared/article';
import { unquote, withoutComment } from '../../shared/frontmatter';

export interface Passage {
  before: string;
  value: string;
  after: string;
  field: boolean;
  encode(value: string): string;
}

/** Preserve the exact bytes outside the clicked block, including CRLF and Markdown delimiters. */
export function passageAt(source: string, data: DOMStringMap, label = ''): Passage | undefined {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const slice = (from: number, to: number): Passage => ({
    before: source.slice(0, from), value: source.slice(from, to), after: source.slice(to),
    field: false, encode: value => value,
  });
  const starts = [0];
  for (const match of source.matchAll(/\n/g)) starts.push(match.index + 1);
  const field = data.field;
  if (field) {
    const { end } = readFrontmatter(source);
    if (field === 'empty') {
      const prefix = !source || source.endsWith(eol + eol) ? '' : source.endsWith(eol) ? eol : eol + eol;
      return { ...slice(source.length, source.length), encode: v => v ? prefix + v : '' };
    }
    for (const match of source.slice(0, end).matchAll(/^([^:\r\n]+):[ \t]+(.*)$/gm)) {
      const key = match[1]!.trim().toLowerCase();
      if (key !== field.toLowerCase() && !(field === 'summary' && key === 'description')) continue;
      const raw = withoutComment(match[2]!);
      const from = match.index + match[0].length - match[2]!.length;
      const value = unquote(raw);
      return {
        ...slice(from, from + raw.length), value, field: true,
        encode: v => v === value ? raw : JSON.stringify(v),
      };
    }
    if (field !== 'title') return;
    const start = starts[Number(data.headingLine) - 1] ?? end;
    const setext = /^([^\r\n]+)\r?\n {0,3}=+[ \t]*(?:\r?\n|$)/.exec(source.slice(start));
    if (setext) return slice(start, start + setext[1]!.length);
    const heading = /^( {0,3}#[ \t]+)(.*?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(source.slice(start));
    if (heading) return slice(start + heading[1]!.length, start + heading[1]!.length + heading[2]!.length);
    // A filename fallback has no source line. Give the note its own title on first input.
    return { ...slice(end, end), value: label, field: true, encode: v => v && v !== label ? '# ' + v + eol + eol : '' };
  }
  const start = starts[Number(data.sourceLine) - 1];
  const last = starts[Number(data.endLine) - 1];
  if (start === undefined || last === undefined) return;
  let from = start + Number(data.column) - 1;
  let to = last + Number(data.endColumn) - 1;
  if (!(from >= 0 && to >= from && to <= source.length)) return;
  // Keep line separators beside standalone images outside the editable text.
  if (to > from && source[to - 1] === '\n') {
    to--;
    if (source[to - 1] === '\r') to--;
  }
  const raw = source.slice(from, to);
  const heading = /^(#{1,6}[ \t]+)(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(raw);
  if (heading) {
    from += heading[1]!.length;
    to = from + heading[2]!.length;
  } else if (/\r?\n {0,3}(?:=+|-+)[ \t]*$/.test(raw)) {
    to = from + raw.lastIndexOf('\n');
    if (source[to - 1] === '\r') to--;
  }
  return slice(from, to);
}
