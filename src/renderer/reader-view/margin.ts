import { footnoteInsertion } from '../../shared/article/footnotes';
import type { Nodes } from 'mdast';
import type { WsPath } from '../../contracts/paths';
import { readNoteProperties } from '../../shared/article';
import { parseMarkdown } from '../../shared/md-bridge';
import { linkText } from '../../shared/references/resolve';

export interface Anchor { start: number; end: number }

export function addNote(source: string, at: number, note: string) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const { marker, definition } = footnoteInsertion(source, at, note, nl);
  return source.slice(0, at) + marker + source.slice(at) + definition;
}

export function addImage(source: string, at: number, note: WsPath, image: WsPath, caption: string) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  const alt = caption.trim().replace(/[\\[\]]/g, '\\$&');
  const url = linkText(note, image, '', false);
  return source.slice(0, at) + `![${alt}](${url})` + nl + nl + source.slice(at);
}

/** Clean up a standalone image's blank separator without touching a gallery neighbour. */
export function removeImage(source: string, start: number, end: number) {
  const before = source.slice(0, start);
  const after = source.slice(end);
  if (!before || before.endsWith('\n')) return before + after.replace(/^(?:\r?\n){1,2}/, '');
  return before + after;
}

/** Remove references in this block only. A definition may still serve other passages. */
export function removeNote(source: string, id: string, anchor: Anchor) {
  const cuts: Anchor[] = [];
  let shared = false;
  let definition: Anchor | undefined;
  const visit = (node: Nodes) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      if (node.type === 'footnoteReference' && node.identifier === id) {
        if (start >= anchor.start && end <= anchor.end) cuts.push({ start, end });
        else shared = true;
      }
      if (node.type === 'footnoteDefinition' && node.identifier === id) definition ??= { start, end };
    }
    if ('children' in node) node.children.forEach(visit);
  };
  visit(parseMarkdown(source));
  if (!cuts.length) return source;
  if (!shared && definition) {
    const trailing = /^(?:\r?\n){1,2}/.exec(source.slice(definition.end));
    definition.end += trailing?.[0].length ?? 0;
    cuts.push(definition);
  }
  return cuts.sort((a, b) => b.start - a.start).reduce((s, r) => s.slice(0, r.start) + s.slice(r.end), source);
}

export function removeCover(source: string) {
  const { end, properties } = readNoteProperties(source);
  const cover = properties.find(p => /^(cover|image)$/i.test(p.key));
  if (!cover || Array.isArray(cover.value)) return source;
  const toml = /^\uFEFF?\+\+\+/.test(source);
  const key = toml ? /^[ \t]*(cover|image)[ \t]*=/i : /^(cover|image)[ \t]*:/i;
  const header = source.slice(0, end);
  for (const row of header.matchAll(/^.+\r?\n/gm)) {
    if (toml && /^\s*\[/.test(row[0])) break;
    if (key.exec(row[0])?.[1]?.toLowerCase() !== cover.key.toLowerCase()) continue;
    const fence = toml ? '+++' : '---';
    const field = readNoteProperties(fence + '\n' + row[0] + fence).properties[0];
    if (field?.value === cover.value) return source.slice(0, row.index) + source.slice(row.index + row[0].length);
  }
  return source;
}
