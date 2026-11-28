import { Fragment, type Node as PmNode } from 'prosemirror-model';
import { schema } from '../../src/shared/md-bridge';

export const EDIT_SUFFIX = ' edited';

/**
 * The patch gate's programmatic edit of one top-level block: append a word to
 * its first text block, or change an opaque block's mdast. Returns null when the
 * block has nothing to edit (a horizontal rule).
 */
export function editBlock(node: PmNode): PmNode | null {
  return node.type.name === 'rawBlock' ? editRaw(node) : appendText(node);
}

function appendText(node: PmNode): PmNode | null {
  if (node.isTextblock) return node.copy(node.content.append(Fragment.from(schema.text(EDIT_SUFFIX))));
  for (let i = 0; i < node.childCount; i++) {
    const edited = appendText(node.child(i));
    if (edited) return node.copy(node.content.replaceChild(i, edited));
  }
  return null;
}

type Loose = { type: string; value?: string; url?: string; children?: Loose[] };

function editRaw(node: PmNode): PmNode {
  const mdast = structuredClone(node.attrs.mdast) as Loose;
  if (mdast.type === 'html') mdast.value += EDIT_SUFFIX;
  else if (mdast.type === 'definition') mdast.url += '-edited';
  else if (!appendToFirstText(mdast)) throw new Error(`patch gate: no edit for raw ${mdast.type}`);
  return schema.nodes.rawBlock.create({ ...node.attrs, mdast });
}

function appendToFirstText(node: Loose): boolean {
  if (node.type === 'text' && typeof node.value === 'string') {
    node.value += EDIT_SUFFIX;
    return true;
  }
  return (node.children ?? []).some(appendToFirstText);
}

export function insertedParagraph(): PmNode {
  return schema.nodes.paragraph.create(null, schema.text('Inserted paragraph.'));
}
