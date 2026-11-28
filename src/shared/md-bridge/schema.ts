import { Schema, type SchemaSpec } from 'prosemirror-model';

/**
 * Draft Rich Note View schema (VISION Clarification 1). Smallest node set that
 * covers headings, lists, checklists, tables, callouts, code blocks, inline
 * images, links and `[[wikilinks]]`. Anything else becomes `rawBlock` or
 * `rawInline`, which carry the mdast subtree unchanged. Phase 4 starts here.
 *
 * Mark order is nesting order when two marks cover exactly the same text:
 * earlier marks wrap later ones, and `code` is always innermost. Bold before
 * italic reproduces both `**_a_**` and `***a***` byte for byte; bold before
 * link reproduces `**[a](x)**`, the form agents write.
 */
export const schemaSpec = {
  nodes: {
    doc: { content: 'block*' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', defining: true, attrs: { level: { default: 1 } } },
    blockquote: { group: 'block', content: 'block*', defining: true },
    callout: {
      group: 'block',
      content: 'calloutTitle block*',
      defining: true,
      attrs: { calloutType: { default: 'note' }, fold: { default: '' }, bodyJoin: { default: 'blank' } },
    },
    calloutTitle: { content: 'inline*' },
    bulletList: { group: 'block', content: 'listItem+', attrs: { spread: { default: false } } },
    orderedList: { group: 'block', content: 'listItem+', attrs: { start: { default: 1 }, spread: { default: false } } },
    /** `checked: null` is a plain item; true/false make it a checklist item. */
    listItem: { content: 'block*', defining: true, attrs: { checked: { default: null }, spread: { default: false } } },
    codeBlock: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      attrs: { language: { default: null }, meta: { default: null } },
    },
    horizontalRule: { group: 'block' },
    table: { group: 'block', content: 'tableRow+', attrs: { align: { default: [] } } },
    tableRow: { content: '(tableHeader | tableCell)*' },
    tableHeader: { content: 'inline*' },
    tableCell: { content: 'inline*' },
    /** Opaque block: raw HTML, definitions, footnote definitions, anything outside the schema. */
    rawBlock: { group: 'block', atom: true, attrs: { kind: {}, mdast: {}, source: { default: '' } } },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true },
    /** `ref` is set for reference-style images (`![alt][id]`); `src` is then null. */
    image: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { src: { default: null }, alt: { default: null }, title: { default: null }, ref: { default: null } },
    },
    wikiLink: { group: 'inline', inline: true, atom: true, attrs: { value: {}, embed: { default: false } } },
    /** Opaque inline: inline HTML, footnote references, anything outside the schema. */
    rawInline: { group: 'inline', inline: true, atom: true, attrs: { kind: {}, mdast: {}, source: { default: '' } } },
  },
  marks: {
    bold: {},
    italic: {},
    strike: {},
    /** `ref` is set for reference-style links (`[text][id]`); `href` is then null. */
    link: { attrs: { href: { default: null }, title: { default: null }, ref: { default: null } }, inclusive: false },
    code: {},
  },
} satisfies SchemaSpec;

/**
 * The renderer builds its editor schema from `schemaSpec` plus DOM rendering
 * (Phase 4 decision 1), so the worker's schema and the editor's cannot drift.
 */
export const schema = new Schema(schemaSpec);

/** `.txt` in the rich editor (Phase 4 decision 7): one paragraph per line, nothing else. */
export const textSchemaSpec = {
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*', marks: '' },
    text: {},
  },
  marks: {},
} satisfies SchemaSpec;

export const textSchema = new Schema(textSchemaSpec);

/** `{ type, identifier, label }` of a reference-style link or image. */
export interface RefAttrs {
  type: 'full' | 'collapsed' | 'shortcut';
  identifier: string;
  label: string | null;
}
