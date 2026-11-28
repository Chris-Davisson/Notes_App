import { type DOMOutputSpec, type MarkSpec, type Node as PmNode, type NodeSpec, Schema } from 'prosemirror-model';
import { schemaSpec, textSchemaSpec } from '../../shared/md-bridge/schema';

/**
 * The editor's schemas: md-bridge's specs plus DOM rendering and paste rules
 * (Phase 4 decision 1). Names, content, groups and attributes come from
 * md-bridge unchanged, so a document crosses the worker boundary as JSON.
 *
 * Links render as spans, never anchors: a click in the editor must not
 * navigate the app window. Images, wikilinks, checklist items and raw content
 * get node views (`node-views.ts`); `toDOM` here is their copy-and-paste form.
 */
type NodeName = keyof typeof schemaSpec.nodes;
type MarkName = keyof typeof schemaSpec.marks;

const headings = [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } }));

const nodeDom: { [K in NodeName]?: Partial<NodeSpec> } = {
  paragraph: { parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
  heading: { parseDOM: headings, toDOM: (n) => [`h${n.attrs.level as number}`, 0] },
  blockquote: { parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
  callout: {
    toDOM: (n) => ['div', { class: `rich-callout rich-callout--${String(n.attrs.calloutType).toLowerCase()}`, 'data-callout': n.attrs.calloutType as string }, 0],
  },
  calloutTitle: { toDOM: () => ['div', { class: 'rich-callout__title' }, 0] },
  bulletList: { parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
  orderedList: {
    parseDOM: [{ tag: 'ol', getAttrs: (el) => ({ start: Number((el as HTMLElement).getAttribute('start') ?? 1) || 1 }) }],
    toDOM: (n) => ['ol', n.attrs.start === 1 ? {} : { start: n.attrs.start as number }, 0],
  },
  listItem: {
    parseDOM: [{ tag: 'li' }],
    toDOM: (n) => (n.attrs.checked === null ? ['li', 0] : ['li', { class: 'rich-task', 'data-checked': String(n.attrs.checked) }, 0]),
  },
  codeBlock: {
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
    toDOM: (n) => ['pre', { class: 'rich-code', 'data-language': (n.attrs.language as string | null) ?? '' }, ['code', 0]],
  },
  horizontalRule: { parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
  table: { toDOM: () => ['table', { class: 'rich-table' }, ['tbody', 0]] },
  tableRow: { toDOM: () => ['tr', 0] },
  tableHeader: { toDOM: () => ['th', 0] },
  tableCell: { toDOM: () => ['td', 0] },
  rawBlock: { toDOM: (n) => ['pre', { class: 'rich-raw', 'data-kind': n.attrs.kind as string }, n.attrs.source as string] },
  hardBreak: { parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  image: { toDOM: (n) => ['span', { class: 'rich-image-alt' }, (n.attrs.alt as string | null) ?? ''] },
  wikiLink: { toDOM: (n) => ['span', { class: 'rich-wikilink' }, n.attrs.value as string] },
  rawInline: { toDOM: (n) => ['code', { class: 'rich-raw-inline' }, n.attrs.source as string] },
};

const markDom: { [K in MarkName]: Partial<MarkSpec> } = {
  bold: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
  italic: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
  strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }], toDOM: () => ['s', 0] },
  link: {
    parseDOM: [{ tag: 'a[href]', getAttrs: (el) => ({ href: (el as HTMLElement).getAttribute('href'), title: (el as HTMLElement).getAttribute('title') }) }],
    toDOM: (m): DOMOutputSpec => {
      const ref = m.attrs.ref as { identifier: string } | null;
      const href = (m.attrs.href as string | null) ?? '';
      return ['span', { class: 'rich-link', 'data-href': href, ...(ref ? { 'data-ref': ref.identifier } : {}), title: href || (ref?.identifier ?? '') }, 0];
    },
  },
  code: { parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
};

function withDom<S extends NodeSpec | MarkSpec>(spec: Record<string, S>, dom: Record<string, Partial<S> | undefined>): Record<string, S> {
  const out: Record<string, S> = {};
  // Key order is the schema's rank order (marks nest by it), so it must stay md-bridge's.
  for (const [name, s] of Object.entries(spec)) out[name] = { ...s, ...(dom[name] ?? {}) };
  return out;
}

export const editorSchema = new Schema({
  nodes: withDom<NodeSpec>(schemaSpec.nodes, nodeDom),
  marks: withDom<MarkSpec>(schemaSpec.marks, markDom),
});

export const editorTextSchema = new Schema({
  nodes: withDom<NodeSpec>(textSchemaSpec.nodes, { paragraph: { parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] } }),
  marks: {},
});

export function schemaFor(kind: 'md' | 'txt'): Schema {
  return kind === 'md' ? editorSchema : editorTextSchema;
}

/** Top-level children, for block diffs. */
export function topLevel(doc: PmNode): PmNode[] {
  const out: PmNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
}
