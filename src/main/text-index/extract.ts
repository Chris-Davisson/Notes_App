import { parseCanvas } from '../../shared/canvas-format';
import type { SearchSnippet } from '../../contracts/text-index';

export type SearchLocation = { line: number; target: NonNullable<SearchSnippet['target']> };

/**
 * Block: text-index. The searchable text of a file (Phase 6 decision 3): a
 * page's visible text, a board's card text, labels and file names, and any
 * other text file as it is.
 */
export function searchableText(path: string, text: string, locations?: SearchLocation[]): string {
  if (/\.(?:canvas|page)$/i.test(path)) return boardText(text, locations);
  if (/\.html?$/i.test(path)) return pageText(text);
  return text;
}

function boardText(text: string, locations?: SearchLocation[]): string {
  const parsed = parseCanvas(text, { fileRefs: false });
  if (!parsed.ok) return '';
  const out: string[] = [];
  let line = 1;
  const add = (value: string, id: string, kind: 'node' | 'edge') => {
    out.push(value);
    if (!locations) return;
    locations.push({ line, target: { kind, id } });
    line += 1 + (value.match(/\r\n?|\n/g)?.length ?? 0);
  };
  for (const n of parsed.canvas.data.nodes) {
    if (n.type === 'text') add(n.text, n.id, 'node');
    else if (n.type === 'file') add(n.file, n.id, 'node');
    else if (n.type === 'link') add(n.url, n.id, 'node');
    if (typeof n.label === 'string' && n.label) add(n.label, n.id, 'node');
  }
  for (const e of parsed.canvas.data.edges) if (typeof e.label === 'string' && e.label) add(e.label, e.id, 'edge');
  return out.join('\n');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Visible text: no scripts, styles or tags; lines kept where block tags were. */
function pageText(html: string): string {
  return html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(p|div|li|h[1-6]|br|tr|section|article|header|footer|pre|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
}
