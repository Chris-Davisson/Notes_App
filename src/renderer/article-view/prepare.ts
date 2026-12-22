import type { FootnoteDefinition, Nodes, Paragraph, Root, RootContent } from 'mdast';
import type { WsPath } from '../../contracts/paths';
import { articleHead, readNoteProperties } from '../../shared/article';
import { parseMarkdown } from '../../shared/md-bridge';
import { wsBasename } from '../../shared/workspace-path';

export function plain(node: Nodes): string {
  if ('value' in node && typeof node.value === 'string') {
    if (node.type !== 'wikiLink') return node.value;
    const [target = '', alias] = node.value.split('|');
    return alias ?? target;
  }
  return 'children' in node ? (node.children as Nodes[]).map(plain).join('') : '';
}

const isImage = (c: Nodes) => c.type === 'image' || c.type === 'imageReference' ||
  (c.type === 'wikiLink' && c.embed && /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)([?#|]|$)/i.test(c.value));
const space = (c: Nodes) => c.type === 'break' || (c.type === 'text' && !c.value.trim());

/** Markdown joins adjacent lines into a single paragraph. Preserve images placed
 * on their own lines as separate figures, keeping in-sentence images inline. */
function separateFigures(node: RootContent, source: string): RootContent[] {
  if (node.type !== 'paragraph' || !node.children.some(isImage) || node.children.every(c => isImage(c) || space(c))) return [node];
  const parts: Paragraph[] = [];
  let group: Paragraph['children'] = [];
  const flush = () => {
    const first = group.find(c => !space(c));
    if (first?.position) {
      const start = { ...first.position.start };
      if (first.type === 'text' && /^\r?\n/.test(first.value)) {
        start.line++;
        start.column = 1;
        if (start.offset !== undefined) start.offset = source.indexOf('\n', start.offset) + 1;
      }
      parts.push({ type: 'paragraph', children: group, position: { start, end: group.at(-1)!.position!.end } });
    }
    group = [];
  };
  for (const c of node.children) {
    const from = c.position?.start.offset;
    const to = c.position?.end.offset;
    if (isImage(c) && from !== undefined && to !== undefined &&
      !source.slice(source.lastIndexOf('\n', from) + 1, from).trim() && /^[ \t]*(?:\r?\n|$)/.test(source.slice(to))) {
      flush();
      group.push(c);
      flush();
    } else group.push(c);
  }
  flush();
  return parts;
}

export function figureItems(node: Nodes, titles: Map<string, string>) {
  if (node.type !== 'paragraph') return null;
  const items = node.children.filter(c => !space(c));
  if (!items.length || !items.every(isImage)) return null;
  return items.map(item => {
    const title = item.type === 'image' ? item.title : item.type === 'imageReference' ? titles.get(item.identifier) : undefined;
    const alt = item.type === 'wikiLink' ? item.value.split('|')[1] : 'alt' in item ? item.alt : '';
    const label = alt?.trim() ?? '';
    const caption = title?.trim() || (/^(?:image|photo|\d+(?:x\d+)?)$|\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(label) ? '' : label);
    return { item, caption };
  });
}

const normalized = (title: string) => title.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** All positions refer to the original source, including properties and CRLF.
 * Derived data lives only as long as this render. No view state or file access. */
export function prepareNote(source: string, path: WsPath) {
  const fm = readNoteProperties(source);
  const head = articleHead(fm);
  let root: Root;
  try {
    root = parseMarkdown(source);
  } catch {
    root = { type: 'root', children: [{ type: 'code', value: source }] };
  }
  const titles = new Map<string, string>();
  const footnotes = new Map<string, FootnoteDefinition>();
  const collect = (node: Nodes) => {
    if (node.type === 'definition' && !titles.has(node.identifier)) titles.set(node.identifier, node.title ?? '');
    if (node.type === 'footnoteDefinition' && !footnotes.has(node.identifier)) footnotes.set(node.identifier, node);
    if ('children' in node) node.children.forEach(collect);
  };
  collect(root);
  const visible = root.children.filter(n => !['yaml', 'toml', 'definition', 'footnoteDefinition'].includes(n.type));
  const first = visible[0];
  const heading = first?.type === 'heading' && first.depth === 1 ? first : undefined;
  const label = heading && plain(heading);
  const promoted = heading && label && (!head.title || normalized(label) === normalized(head.title)) ? heading : undefined;
  const title = head.title || label || wsBasename(path).replace(/\.[^.]+$/, '');
  const titleLine = head.title ? head.lines.title! : promoted?.position?.start.line ?? 1;
  const sections: { text: string; depth: number; block: number }[] = [];
  const ids = new Map<string, number>();
  const references = (node: Nodes) => {
    const counts = new Map<string, number>();
    const visit = (child: Nodes) => {
      if (child.type === 'footnoteDefinition') return;
      if (child.type === 'footnoteReference') {
        const id = child.identifier;
        counts.set(id, (counts.get(id) ?? 0) + 1);
        if (!ids.has(id)) ids.set(id, ids.size + 1);
      }
      if ('children' in child) child.children.forEach(visit);
    };
    visit(node);
    return counts;
  };
  const body = visible.filter(n => n !== promoted).flatMap(n => separateFigures(n, source)).map((node, block) => {
    if (node.type === 'heading' && node.depth <= 3) sections.push({ text: plain(node) || 'Untitled section', depth: node.depth, block });
    const counts = references(node);
    return { node, counts, refs: [...counts.keys()] };
  });
  // Number direct citations first. Map iteration visits newly discovered
  // citations once, including when definitions form a cycle.
  const nested = new Map<string, string[]>();
  for (const id of ids.keys()) {
    const definition = footnotes.get(id);
    if (definition) nested.set(id, definition.children.flatMap(child => [...references(child).keys()]));
  }
  for (const block of body) {
    const seen = new Set(block.refs);
    for (const id of seen) for (const next of nested.get(id) ?? []) seen.add(next);
    block.refs = [...seen];
  }
  return { root, body, title, titleLine, head, titles, sections, ids, footnotes,
    start: promoted?.position?.end.offset ?? fm.end };
}
