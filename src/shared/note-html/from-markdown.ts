import type { Blockquote, Nodes, Paragraph, PhrasingContent, Root, RootContent } from 'mdast';
import { targetSuffix } from '../references/resolve';
import { type Element, h, type Html, IMAGE_FILE, type Span } from './tree';

type Targets = Map<string, { url: string; title?: string | null }>;

/** The first definition of an ID wins, as in CommonMark. */
function linkTargets(root: Root): Targets {
  const found: Targets = new Map();
  const visit = (node: Nodes) => {
    if (node.type === 'definition' && !found.has(node.identifier)) found.set(node.identifier, node);
    if ('children' in node) node.children.forEach(visit);
  };
  visit(root);
  return found;
}

function spanOf(node: Nodes, below = 0): Span | undefined {
  const { start, end } = node.position ?? {};
  return start?.offset === undefined || end?.offset === undefined ? undefined
    : { line: start.line + below, endLine: end.line, start: start.offset, end: end.offset };
}

/** Markdown to the HTML it means. Links, images and citations keep what the file says; drawing resolves them. */
function converter(targets: Targets) {
  const all = (nodes: readonly Nodes[]): Html[] => nodes.flatMap(one);
  const one = (node: Nodes): Html[] => {
    const at = spanOf(node);
    const wrap = (tag: string, attrs: Parameters<typeof h>[1] = {}) => [h(tag, attrs, 'children' in node ? all(node.children) : [], at)];
    switch (node.type) {
      case 'text': return [node.value];
      case 'paragraph': return wrap('p');
      case 'heading': return wrap('h' + Math.min(node.depth, 6));
      case 'emphasis': return wrap('em');
      case 'strong': return wrap('strong');
      case 'delete': return wrap('del');
      case 'inlineCode': return [h('code', {}, [node.value], at)];
      case 'code': return [h('pre', { 'data-language': node.lang ?? '', 'data-meta': node.meta }, [h('code', {}, [node.value])], at)];
      case 'blockquote': return [callout(node, all) ?? h('blockquote', {}, all(node.children), at)];
      case 'list': return wrap(node.ordered ? 'ol' : 'ul', { start: node.ordered && node.start != null && node.start !== 1 ? String(node.start) : null });
      case 'listItem': return wrap('li', { 'data-checked': node.checked == null ? null : String(node.checked) });
      case 'thematicBreak': return [h('hr', {}, [], at)];
      case 'break': return [h('br', {})];
      case 'link': return wrap('a', { href: node.url });
      case 'linkReference': return wrap('a', { href: targets.get(node.identifier)?.url });
      case 'image': return [h('img', { src: node.url, alt: node.alt, title: node.title }, [], at)];
      case 'imageReference': {
        const target = targets.get(node.identifier);
        return [h('img', { src: target?.url, alt: node.alt, title: target?.title }, [], at)];
      }
      case 'wikiLink': {
        const [target = '', alias] = node.value.split('|');
        const base = target.slice(0, target.length - targetSuffix(target).length);
        return [node.embed && IMAGE_FILE.test(base)
          ? h('img', { 'data-wiki': target, alt: alias ?? base }, [], at)
          : h('a', { 'data-wiki': target }, [alias ?? target], at)];
      }
      case 'footnoteReference': return [h('a', { 'data-cite': node.identifier }, [], at)];
      case 'table': {
        const [head, ...rows] = node.children.map((row, r) =>
          h('tr', {}, row.children.map(cell => h(r ? 'td' : 'th', r ? {} : { scope: 'col' }, all(cell.children)))));
        return [h('table', {}, [h('thead', {}, head ? [head] : []), ...(rows.length ? [h('tbody', {}, rows)] : [])], at)];
      }
      // HTML inside Markdown is shown as it was written.
      case 'html': return [h('code', { 'data-raw': '' }, [node.value], at)];
      default: return [];
    }
  };
  return { all, one };
}

/** `> [!type] Title` as a callout: a title, then the body. */
function callout(node: Blockquote, all: (nodes: readonly Nodes[]) => Html[]): Element | null {
  const first = node.children[0];
  const head = first?.type === 'paragraph' ? first.children[0] : undefined;
  if (first?.type !== 'paragraph' || head?.type !== 'text') return null;
  const mark = /^\[!([A-Za-z][\w-]*)\]([+-]?)(?=$|[ \r\n])/.exec(head.value);
  if (!mark) return null;
  const after = head.value.slice(mark[0].length);
  const nl = after.indexOf('\n');
  const title = (nl < 0 ? after : after.slice(0, nl)).trim();
  const rest: PhrasingContent[] = nl < 0 ? first.children.slice(1) : [{ type: 'text', value: after.slice(nl + 1) }, ...first.children.slice(1)];
  const heading: Html[] = nl < 0 ? [title, ...all(rest)] : [title];
  return h('aside', { 'data-callout': mark[1]! }, [
    h('header', {}, title || nl >= 0 || rest.length ? heading : [mark[1]!]),
    ...(nl >= 0 ? [h('p', {}, all(rest), spanOf(first, 1))] : []),
    ...all(node.children.slice(1)),
  ], spanOf(node));
}

const isImage = (node: Nodes) => node.type === 'image' || node.type === 'imageReference' ||
  (node.type === 'wikiLink' && node.embed && IMAGE_FILE.test(node.value.split(/[?#|]/)[0]!));
const isSpace = (node: Nodes) => node.type === 'break' || (node.type === 'text' && !node.value.trim());

/** Markdown joins adjacent lines into one paragraph. An image on its own line
 * is a figure of its own; an image in a sentence stays there. */
function separateFigures(node: RootContent, source: string): RootContent[] {
  if (node.type !== 'paragraph' || !node.children.some(isImage) || node.children.every(c => isImage(c) || isSpace(c))) return [node];
  const parts: Paragraph[] = [];
  let group: Paragraph['children'] = [];
  const flush = () => {
    const first = group.find(c => !isSpace(c));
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

/** Each top-level part of the file in order, for a card. Properties and definitions have a place but no HTML. */
export function markdownParts(root: Root): { at: Span | undefined; html: Html[] }[] {
  const { one } = converter(linkTargets(root));
  return root.children.map(node => ({ at: spanOf(node), html: one(node) }));
}

/** Top-level blocks, and the footnotes they can cite. */
export function markdownBlocks(root: Root, source: string) {
  const { all, one } = converter(linkTargets(root));
  const footnotes = new Map<string, Html[]>();
  const collect = (node: Nodes) => {
    if (node.type === 'footnoteDefinition' && !footnotes.has(node.identifier)) footnotes.set(node.identifier, all(node.children));
    if ('children' in node) node.children.forEach(collect);
  };
  collect(root);
  const blocks = root.children.flatMap(node => separateFigures(node, source)).flatMap(one).filter(node => typeof node === 'object');
  return { blocks, footnotes };
}
