import type { AlignType, ListItem, Parent, PhrasingContent, RootContent, TableCell, TableRow } from 'mdast';
import type { Mark, Node as PmNode } from 'prosemirror-model';
import type { Callout } from './mdast-ext';
import { type RefAttrs, schema } from './schema';
import { stripPositions } from './strip';

const MARK_ORDER = Object.keys(schema.marks);

/** Editor schema → mdast. Inverse of `blockToPm`. */
export function blockToMdast(node: PmNode): RootContent {
  const a = node.attrs;
  switch (node.type.name) {
    case 'paragraph':
      return { type: 'paragraph', children: inlinesToMdast(node) };
    case 'heading':
      return { type: 'heading', depth: a.level as 1, children: inlinesToMdast(node) };
    case 'horizontalRule':
      return { type: 'thematicBreak' };
    case 'blockquote':
      return { type: 'blockquote', children: blocks(node) as never };
    case 'callout': {
      const [title, ...body] = children(node);
      const callout: Callout = {
        type: 'callout',
        calloutType: a.calloutType as string,
        fold: a.fold as Callout['fold'],
        bodyJoin: a.bodyJoin as Callout['bodyJoin'],
        title: title ? inlinesToMdast(title) : [],
        children: body.map(blockToMdast) as Callout['children'],
      };
      return callout;
    }
    case 'bulletList':
    case 'orderedList': {
      const ordered = node.type.name === 'orderedList';
      const items: ListItem[] = children(node).map((item) => ({
        type: 'listItem',
        spread: item.attrs.spread as boolean,
        checked: item.attrs.checked as boolean | null,
        children: blocks(item) as ListItem['children'],
      }));
      return { type: 'list', ordered, start: ordered ? (a.start as number) : null, spread: a.spread as boolean, children: items };
    }
    case 'codeBlock':
      return { type: 'code', lang: a.language as string | null, meta: a.meta as string | null, value: node.textContent };
    case 'table': {
      const rows: TableRow[] = children(node).map((row) => ({
        type: 'tableRow',
        children: children(row).map((cell): TableCell => ({ type: 'tableCell', children: inlinesToMdast(cell) })),
      }));
      return { type: 'table', align: a.align as AlignType[], children: rows };
    }
    case 'rawBlock':
      return stripPositions(a.mdast as RootContent);
    default:
      throw new Error(`md-bridge: no mdast mapping for block ${node.type.name}`);
  }
}

function children(node: PmNode): PmNode[] {
  const out: PmNode[] = [];
  node.forEach((c) => out.push(c));
  return out;
}

function blocks(node: PmNode): RootContent[] {
  return children(node).map(blockToMdast);
}

/**
 * Rebuilds nested phrasing from flat marks. A mark that runs further opens
 * first; marks covering exactly the same text nest in schema order.
 */
export function inlinesToMdast(parent: PmNode): PhrasingContent[] {
  const nodes = children(parent);
  const root: Parent = { type: 'paragraph', children: [] };
  const stack: { mark: Mark; node: Parent }[] = [];
  const top = () => stack[stack.length - 1]?.node ?? root;

  nodes.forEach((node, i) => {
    const marks = node.marks.filter((m) => m.type.name !== 'code');
    let keep = 0;
    while (keep < stack.length && stack[keep]!.mark.isInSet(marks)) keep++;
    stack.length = keep;
    const open = marks
      .filter((m) => !stack.some((s) => s.mark.eq(m)))
      .map((mark) => ({ mark, extent: extent(nodes, i, mark), rank: MARK_ORDER.indexOf(mark.type.name) }))
      .sort((x, y) => y.extent - x.extent || x.rank - y.rank);
    for (const { mark } of open) {
      const wrapper = wrapperFor(mark);
      append(top(), wrapper);
      stack.push({ mark, node: wrapper });
    }
    append(top(), leafFor(node));
  });
  return root.children as PhrasingContent[];
}

function extent(nodes: PmNode[], from: number, mark: Mark): number {
  let i = from;
  while (i < nodes.length && mark.isInSet(nodes[i]!.marks)) i++;
  return i - from;
}

function append(parent: Parent, child: PhrasingContent): void {
  const last = parent.children[parent.children.length - 1];
  if (child.type === 'text' && last?.type === 'text') last.value += child.value;
  else (parent.children as PhrasingContent[]).push(child);
}

function wrapperFor(mark: Mark): PhrasingContent & Parent {
  switch (mark.type.name) {
    case 'italic':
      return { type: 'emphasis', children: [] };
    case 'bold':
      return { type: 'strong', children: [] };
    case 'strike':
      return { type: 'delete', children: [] };
    case 'link': {
      const ref = mark.attrs.ref as RefAttrs | null;
      return ref
        ? { type: 'linkReference', identifier: ref.identifier, label: ref.label, referenceType: ref.type, children: [] }
        : { type: 'link', url: mark.attrs.href as string, title: mark.attrs.title as string | null, children: [] };
    }
    default:
      throw new Error(`md-bridge: no mdast mapping for mark ${mark.type.name}`);
  }
}

function leafFor(node: PmNode): PhrasingContent {
  const a = node.attrs;
  switch (node.type.name) {
    case 'text':
      return node.marks.some((m) => m.type.name === 'code')
        ? { type: 'inlineCode', value: node.text ?? '' }
        : { type: 'text', value: node.text ?? '' };
    case 'hardBreak':
      return { type: 'break' };
    case 'image': {
      const ref = a.ref as RefAttrs | null;
      return ref
        ? { type: 'imageReference', identifier: ref.identifier, label: ref.label, referenceType: ref.type, alt: a.alt as string | null }
        : { type: 'image', url: a.src as string, alt: a.alt as string | null, title: a.title as string | null };
    }
    case 'wikiLink':
      return { type: 'wikiLink', value: a.value as string, embed: a.embed as boolean };
    case 'rawInline':
      return stripPositions(a.mdast as PhrasingContent);
    default:
      throw new Error(`md-bridge: no mdast mapping for inline ${node.type.name}`);
  }
}
