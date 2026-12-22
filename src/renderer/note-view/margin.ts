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

interface Definition extends Anchor { id: string; within: Definition | undefined }

/**
 * Remove references in this block only, then the note if nothing else cites it.
 * Notes cited only by a removed note go too. A note nothing cited before stays.
 */
export function removeNote(source: string, id: string, anchor: Anchor) {
  const cuts: Anchor[] = [];
  const definitions: Definition[] = [];
  const citations: { id: string; within: Definition | undefined }[] = [];
  const links = new Map<string, Definition | undefined>();
  const references: { id: string; within: Definition | undefined }[] = [];
  const visit = (node: Nodes, within?: Definition) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      if (node.type === 'definition' && !links.has(node.identifier)) links.set(node.identifier, within);
      if (node.type === 'linkReference' || node.type === 'imageReference') references.push({ id: node.identifier, within });
      if (node.type === 'footnoteReference') {
        if (!within && node.identifier === id && start >= anchor.start && end <= anchor.end) cuts.push({ start, end });
        else citations.push({ id: node.identifier, within });
      }
      if (node.type === 'footnoteDefinition') definitions.push(within = { id: node.identifier, start, end, within });
    }
    if ('children' in node) node.children.forEach(child => visit(child, within));
  };
  visit(parseMarkdown(source));
  if (!cuts.length) return source;

  // Everything the note leads to. The first definition of an ID is the one shown.
  const unused = new Set<Definition>();
  const follow = (next: string) => {
    const found = definitions.find(d => d.id === next);
    if (!found || unused.has(found)) return;
    unused.add(found);
    citations.filter(c => c.within === found).forEach(c => follow(c.id));
  };
  follow(id);
  // Keep what the rest of the file cites, and any definition written around a kept one.
  const kept = (d: Definition) =>
    citations.some(c => c.id === d.id && !(c.within && unused.has(c.within))) ||
    // Reference definitions inside a footnote can serve links anywhere in the file.
    references.some(r => links.get(r.id) === d && !(r.within && unused.has(r.within))) ||
    definitions.some(inner => inner.within === d && !unused.has(inner));
  for (let found; (found = [...unused].find(kept));) unused.delete(found);

  for (const { start, end, within } of unused) {
    if (within && unused.has(within)) continue;
    // Take the whole line and its blank separator. After a quote or list marker,
    // take only the note, or the next line would move up into the quote or list.
    const line = source.lastIndexOf('\n', start - 1) + 1;
    const alone = !source.slice(line, start).trim();
    const trailing = alone ? /^(?:\r?\n){1,2}/.exec(source.slice(end))?.[0].length ?? 0 : 0;
    cuts.push({ start: alone ? line : start, end: end + trailing });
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
