import type { Root } from 'mdast';
import { Fragment, type Node as PmNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { compareMdast, detectEol, mdBridge, parseMarkdown, schema, semanticGate } from '.';

const load = (text: string) => mdBridge.load({ text, eol: detectEol(text) });

function blocksOf(doc: PmNode): PmNode[] {
  const out: PmNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
}

/** Appends `suffix` to the first text block inside `node`. */
function append(node: PmNode, suffix: string): PmNode {
  if (node.isTextblock) return node.copy(node.content.append(Fragment.from(schema.text(suffix))));
  for (let i = 0; i < node.childCount; i++) {
    const child = append(node.child(i), suffix);
    if (child !== node.child(i)) return node.copy(node.content.replaceChild(i, child));
  }
  return node;
}

function saveWith(text: string, change: (blocks: PmNode[]) => PmNode[]) {
  const loaded = load(text);
  return mdBridge.save(loaded.session, schema.nodes.doc.create(null, change(blocksOf(loaded.doc))));
}

const editBlock = (i: number, suffix = ' edited') => (blocks: PmNode[]) => blocks.map((b, j) => (j === i ? append(b, suffix) : b));

describe('load and save', () => {
  it('writes nothing when nothing was edited', () => {
    const text = '* odd   bullets\n*  everywhere\n\nSetext\n===\n';
    const loaded = load(text);
    const saved = mdBridge.save(loaded.session, loaded.doc);
    expect(saved.mode).toBe('unchanged');
    expect(saved.text).toBe(text);
  });

  it('patches only the edited paragraph, keeping CRLF', () => {
    const text = 'Keep  *this*  spacing.\r\n\r\nEdit me.\r\n\r\n__keep__\r\n';
    const saved = saveWith(text, editBlock(1));
    expect(saved.mode).toBe('blocks');
    expect(saved.text).toBe('Keep  *this*  spacing.\r\n\r\nEdit me. edited\r\n\r\n__keep__\r\n');
  });

  it('holds frontmatter aside and writes it back byte for byte', () => {
    const text = '---\nkey:   value  # comment\n---\n\nBody\n';
    const loaded = load(text);
    expect(loaded.frontmatter).toMatchObject({ format: 'yaml', value: 'key:   value  # comment' });
    expect(loaded.doc.childCount).toBe(1);
    expect(saveWith(text, editBlock(0)).text).toBe('---\nkey:   value  # comment\n---\n\nBody edited\n');
  });

  it('keeps callout markers and wikilinks unescaped in an edited block', () => {
    const saved = saveWith('> [!tip]- Folded\n> See [[Note|alias]].\n', editBlock(0));
    expect(saved.text).toBe('> [!tip]- Folded edited\n> See [[Note|alias]].\n');
  });

  it('patches one list item and leaves the other items and markers alone', () => {
    const text = '* one\n* two\n\n* three\n';
    const saved = saveWith(text, (b) => [b[0]!.copy(b[0]!.content.replaceChild(1, append(b[0]!.child(1), '!')))]);
    expect(saved.text).toBe('* one\n* two!\n\n* three\n');
  });

  it('toggles a checkbox by rewriting only the checkbox', () => {
    const text = '- [X] done\n- [ ] open\n';
    const saved = saveWith(text, (b) => {
      const list = b[0]!;
      const item = list.child(1);
      return [list.copy(list.content.replaceChild(1, item.type.create({ ...item.attrs, checked: true }, item.content)))];
    });
    expect(saved.text).toBe('- [X] done\n- [x] open\n');
  });

  it('patches a paragraph whose reference definition lives in another block', () => {
    const text = 'See [the guide][g].\n\nMiddle.\n\n[g]: ./guide.md\n';
    const saved = saveWith(text, editBlock(0, ' Now.'));
    expect(saved.mode).toBe('blocks');
    expect(saved.text).toBe('See [the guide][g]. Now.\n\nMiddle.\n\n[g]: ./guide.md\n');
  });

  it('replaces both source blocks when two paragraphs merge', () => {
    const text = 'First.\n\nSecond.\n\nThird.\n';
    const saved = saveWith(text, (b) => [schema.nodes.paragraph.create(null, schema.text('First. Second.')), b[2]!]);
    expect(saved).toMatchObject({ mode: 'blocks', replaced: [{ start: 0, end: 15 }] });
    expect(saved.text).toBe('First. Second.\n\nThird.\n');
  });

  it('keeps two lists apart when the paragraph between them is deleted', () => {
    const text = '- a\n- b\n\nBetween.\n\n- c\n';
    const saved = saveWith(text, (b) => [b[0]!, b[2]!]);
    expect(saved.mode).toBe('blocks');
    const reloaded = load(saved.text);
    expect(blocksOf(reloaded.doc).map((n) => n.type.name)).toEqual(['bulletList', 'bulletList']);
  });

  it('copies the edited block’s own style, not the file’s first one', () => {
    const text = '- dash\n\n~~~py\nx\n~~~\n\n+ plus\n+ list\n';
    const saved = saveWith(text, (b) => [b[0]!, b[1]!, schema.nodes.bulletList.create(null, [b[2]!.child(0)])]);
    expect(saved.text).toBe('- dash\n\n~~~py\nx\n~~~\n\n+ plus\n');
  });

  it('returns a fresh session with ranges for the saved text', () => {
    const saved = saveWith('A\n\nB\n', editBlock(0, 'AAA'));
    expect(saved.session.blocks).toEqual([
      { start: 0, end: 4 },
      { start: 6, end: 7 },
    ]);
  });
});

describe('semantic gate', () => {
  it('passes and reports co-extensive mark order it had to normalize', () => {
    expect(semanticGate('**_same_** and **[link](./x.md)**\n')).toEqual({ ok: true, markOrderNormalized: false });
    expect(semanticGate('***triple***\n')).toEqual({ ok: true, markOrderNormalized: false });
    expect(semanticGate('_**flipped**_\n')).toEqual({ ok: true, markOrderNormalized: true });
  });

  it('keeps nested identical emphasis and adjacent identical links as opaque nodes', () => {
    expect(semanticGate('*a _b_ c* and [x](./a.md)[y](./a.md)\n')).toMatchObject({ ok: true });
  });
});

describe('compareMdast', () => {
  it('ignores positions and finds real differences', () => {
    const a = parseMarkdown('# Hi\n');
    const b = parseMarkdown('\n\n# Hi\n');
    expect(compareMdast(a, b)).toMatchObject({ equal: true });
    expect(compareMdast(a, parseMarkdown('## Hi\n'))).toMatchObject({ equal: false });
  });

  it('treats wrappers covering the same content as a set', () => {
    const r = compareMdast(parseMarkdown('**[a](x)**') as Root, parseMarkdown('[**a**](x)') as Root);
    expect(r).toEqual({ equal: true, markOrderNormalized: true });
  });
});

describe('extractLinks', () => {
  it('returns relative links, images, definitions and wikilinks with UTF-16 ranges', () => {
    const text = '🚀 [a](./a.md) ![i](img/p.png "t") [x](https://x.y) [[Note#H|Alias]] ![[e.png]]\n\n[d]: <./my doc.md>\n';
    const links = mdBridge.extractLinks(text);
    expect(links.map((l) => [l.kind, l.target, text.slice(l.targetRange!.start, l.targetRange!.end)])).toEqual([
      ['link', './a.md', './a.md'],
      ['image', 'img/p.png', 'img/p.png'],
      ['wikiLink', 'Note', 'Note'],
      ['wikiLink', 'e.png', 'e.png'],
      ['definition', './my doc.md', './my doc.md'],
    ]);
    expect(text.slice(links[0]!.range.start, links[0]!.range.end)).toBe('[a](./a.md)');
    expect(links[2]).toMatchObject({ heading: 'H', alias: 'Alias', embed: false });
  });

  it('omits the target range when the raw text is escaped', () => {
    const [link] = mdBridge.extractLinks('[a](./a\\_b.md)\n');
    expect(link).toMatchObject({ target: './a_b.md' });
    expect(link!.targetRange).toBeUndefined();
  });

  it('leaves escaped brackets and code as text', () => {
    expect(mdBridge.extractLinks('\\[\\[No]] `[[Code]]`\n')).toEqual([]);
  });
});
