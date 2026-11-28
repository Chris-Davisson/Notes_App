import type { Blockquote, Nodes, Paragraph, PhrasingContent, RootContent } from 'mdast';
import type { Mark, Node as PmNode } from 'prosemirror-model';
import type { CalloutBodyJoin, WikiLink } from './mdast-ext';
import { type RefAttrs, schema } from './schema';
import { stripPositions } from './strip';

const CALLOUT_MARKER = /^\[!([A-Za-z][\w-]*)\]([+-]?)/;

/** Wrapper types ProseMirror would merge with an identical neighbour. */
const MERGEABLE = new Set(['emphasis', 'strong', 'delete', 'link', 'linkReference', 'inlineCode']);

/** mdast → editor schema. One top-level mdast node becomes exactly one top-level editor node. */
export function blockToPm(node: RootContent, source: string): PmNode {
  const n = schema.nodes;
  switch (node.type) {
    case 'paragraph':
      return n.paragraph.create(null, inlines(node.children, source));
    case 'heading':
      return n.heading.create({ level: node.depth }, inlines(node.children, source));
    case 'thematicBreak':
      return n.horizontalRule.create();
    case 'blockquote':
      return calloutToPm(node, source) ?? n.blockquote.create(null, node.children.map((c) => blockToPm(c, source)));
    case 'list': {
      const items = node.children.map((item) =>
        n.listItem.create(
          { checked: item.checked ?? null, spread: item.spread ?? false },
          item.children.map((c) => blockToPm(c, source)),
        ),
      );
      return node.ordered
        ? n.orderedList.create({ start: node.start ?? 1, spread: node.spread ?? false }, items)
        : n.bulletList.create({ spread: node.spread ?? false }, items);
    }
    case 'code':
      return n.codeBlock.create({ language: node.lang ?? null, meta: node.meta ?? null }, node.value ? schema.text(node.value) : null);
    case 'table':
      return n.table.create(
        { align: node.align ?? [] },
        node.children.map((row, r) =>
          n.tableRow.create(
            null,
            row.children.map((cell) => (r === 0 ? n.tableHeader : n.tableCell).create(null, inlines(cell.children, source))),
          ),
        ),
      );
    default:
      return n.rawBlock.create({ kind: node.type, mdast: stripPositions(node), source: sourceOf(node, source) });
  }
}

function calloutToPm(node: Blockquote, source: string): PmNode | null {
  const first = node.children[0];
  if (first?.type !== 'paragraph') return null;
  const head = first.children[0];
  if (head?.type !== 'text') return null;
  const m = CALLOUT_MARKER.exec(head.value);
  if (!m) return null;
  const afterMarker = head.value.slice(m[0].length);
  if (afterMarker !== '' && !/^[ \r\n]/.test(afterMarker)) return null;

  const rest: PhrasingContent[] = [{ ...head, value: afterMarker }, ...first.children.slice(1)];
  const title: PhrasingContent[] = [];
  const body: PhrasingContent[] = [];
  let joined = false;
  for (const child of rest) {
    if (joined) body.push(child);
    else if (child.type === 'text' && child.value.includes('\n')) {
      const i = child.value.indexOf('\n');
      title.push({ type: 'text', value: child.value.slice(0, i).replace(/\r$/, '') });
      body.push({ type: 'text', value: child.value.slice(i + 1) });
      joined = true;
    } else title.push(child);
  }
  const t0 = title[0];
  if (t0?.type === 'text' && t0.value.startsWith(' ')) title[0] = { ...t0, value: t0.value.slice(1) };

  const n = schema.nodes;
  const blocks = node.children.slice(1).map((c) => blockToPm(c, source));
  if (joined) blocks.unshift(n.paragraph.create(null, inlines(body, source)));
  const second = node.children[1]?.position?.start.line;
  const bodyJoin: CalloutBodyJoin = joined ? 'continuation' : second !== undefined && second === (first.position?.end.line ?? 0) + 1 ? 'tight' : 'blank';
  return n.callout.create({ calloutType: m[1], fold: m[2], bodyJoin }, [n.calloutTitle.create(null, inlines(title, source)), ...blocks]);
}

export function inlines(nodes: PhrasingContent[], source: string, marks: readonly Mark[] = []): PmNode[] {
  const out: PmNode[] = [];
  nodes.forEach((node, i) => {
    const prev = nodes[i - 1];
    if (prev && MERGEABLE.has(node.type) && sameWrapper(prev, node)) out.push(rawInline(node, source, marks));
    else inline(node, source, marks, out);
  });
  return out;
}

function inline(node: PhrasingContent, source: string, marks: readonly Mark[], out: PmNode[]): void {
  const n = schema.nodes;
  const m = schema.marks;
  const wrap = (mark: Mark, children: PhrasingContent[]) => {
    // Nested identical marks (`*a _b_ c*`) and empty wrappers cannot be expressed as marks.
    if (children.length === 0 || mark.isInSet(marks)) out.push(rawInline(node, source, marks));
    else out.push(...inlines(children, source, mark.addToSet(marks)));
  };
  switch (node.type) {
    case 'text':
      if (node.value) out.push(schema.text(node.value, marks));
      return;
    case 'emphasis':
      return wrap(m.italic.create(), node.children);
    case 'strong':
      return wrap(m.bold.create(), node.children);
    case 'delete':
      return wrap(m.strike.create(), node.children);
    case 'inlineCode':
      if (node.value) out.push(schema.text(node.value, m.code.create().addToSet(marks)));
      else out.push(rawInline(node, source, marks));
      return;
    case 'link':
      return wrap(m.link.create({ href: node.url, title: node.title ?? null }), node.children);
    case 'linkReference':
      return wrap(m.link.create({ ref: refOf(node) }), node.children);
    case 'image':
      out.push(n.image.create({ src: node.url, alt: node.alt ?? null, title: node.title ?? null }, null, marks));
      return;
    case 'imageReference':
      out.push(n.image.create({ alt: node.alt ?? null, ref: refOf(node) }, null, marks));
      return;
    case 'break':
      out.push(n.hardBreak.create(null, null, marks));
      return;
    case 'wikiLink':
      out.push(n.wikiLink.create({ value: (node as WikiLink).value, embed: (node as WikiLink).embed }, null, marks));
      return;
    default:
      out.push(rawInline(node, source, marks));
  }
}

function rawInline(node: PhrasingContent, source: string, marks: readonly Mark[]): PmNode {
  return schema.nodes.rawInline.create({ kind: node.type, mdast: stripPositions(node), source: sourceOf(node, source) }, null, marks);
}

function refOf(node: { identifier: string; label?: string | null; referenceType: RefAttrs['type'] }): RefAttrs {
  return { type: node.referenceType, identifier: node.identifier, label: node.label ?? null };
}

function sameWrapper(a: PhrasingContent, b: PhrasingContent): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'link' && b.type === 'link') return a.url === b.url && (a.title ?? null) === (b.title ?? null);
  if (a.type === 'linkReference' && b.type === 'linkReference') return a.identifier === b.identifier && a.referenceType === b.referenceType;
  return true;
}

function sourceOf(node: Nodes | Paragraph, source: string): string {
  const s = node.position?.start.offset;
  const e = node.position?.end.offset;
  return s === undefined || e === undefined ? '' : source.slice(s, e);
}
