import { insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, type StateCommand, type TransactionSpec } from '@codemirror/state';
import { describe, expect, it, vi } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { changeListDepth, insertFootnote, insertRule, listKindOf, setHeading, setLink, toggleChecked, toggleCodeBlock, toggleList, toggleQuote, toggleWrap } from './commands';
import { markdownFormat } from './format';
import type { EditorView } from '@codemirror/view';
import { frontmatterSpecs, type PreviewLinks, type PreviewSpec, previewSpecs } from './preview';
import { addPropertyCommand } from './properties-widget';
import { textDiff } from './reload';
import { frontmatterEnd, markdownSyntax } from './syntax';
import { addColumn, addRow, deleteColumn, deleteRow, insertTable, moveCell, tableAt } from './tables';
import { wikiOptions } from './wiki-complete';

/** A state over `text`; `|` marks the caret (or two `|` a selection) and is removed. */
function stateOf(marked: string): EditorState {
  const first = marked.indexOf('|');
  const second = first < 0 ? -1 : marked.indexOf('|', first + 1);
  const text = marked.replace(/\|/g, '');
  const selection = first < 0 ? undefined : second < 0 ? EditorSelection.cursor(first) : EditorSelection.range(first, second - 1);
  const state = EditorState.create({ doc: text, ...(selection ? { selection } : {}), extensions: [markdownSyntax()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** State over plain text (no caret marker), the caret at `at`. */
function plain(text: string, at = 0): EditorState {
  const state = EditorState.create({ doc: text, selection: EditorSelection.cursor(at), extensions: [markdownSyntax()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

const LINKS: PreviewLinks = {
  link: (href) => (/^https?:/.test(href) ? 'external' : href.includes('missing') ? 'broken' : 'file'),
  wiki: (value) => (value.startsWith('Gone') ? 'broken' : value.startsWith('Two') ? 'ambiguous' : 'resolved'),
  image: (src) => (src.includes('missing') ? null : `canvas-file://ws/${src}`),
};

const specs = (state: EditorState, focused = true) => previewSpecs({ state, focused, links: LINKS });
/** The text a preview shows: the document without its hidden ranges, with ◻/☑ for boxes, • for bullets and 🖼 for images. */
function shown(state: EditorState, focused = true): string {
  const list = specs(state, focused)
    .filter((s): s is Extract<PreviewSpec, { from: number; to: number }> => 'from' in s && (s.type !== 'mark' && (s.type !== 'image' || s.replace)))
    .sort((a, b) => a.from - b.from);
  const text = state.doc.toString();
  let out = '';
  let at = 0;
  for (const s of list) {
    if (s.from < at) continue;
    out += text.slice(at, s.from);
    if (s.type === 'checkbox') out += s.checked ? '☑ ' : '◻ ';
    else if (s.type === 'bullet') out += '•';
    else if (s.type === 'image') out += '🖼';
    else if (s.type === 'frontmatter') out += '[Properties]';
    at = s.to;
  }
  return out + text.slice(at);
}

const classesAt = (state: EditorState, line: number) =>
  specs(state)
    .filter((s): s is Extract<PreviewSpec, { type: 'line' }> => s.type === 'line' && s.at === state.doc.line(line).from)
    .map((s) => s.cls)
    .join(' ');

function exec(state: EditorState, command: StateCommand): EditorState {
  let next = state;
  command({ state, dispatch: (tr) => (next = tr.state) });
  return next;
}
const caretOf = (state: EditorState) => {
  const { from, to } = state.selection.main;
  const t = state.doc.toString();
  return from === to ? `${t.slice(0, from)}|${t.slice(from)}` : `${t.slice(0, from)}|${t.slice(from, to)}|${t.slice(to)}`;
};

describe('live preview', () => {
  it('hides block marks off the caret line and shows them on it', () => {
    const state = stateOf('# Title\n\n> quoted\n\n- item\n|line');
    expect(shown(state)).toBe('Title\n\nquoted\n\n• item\nline');
    expect(shown(stateOf('# Ti|tle\n'))).toBe('# Title\n');
    expect(classesAt(state, 1)).toContain('md-h1');
    expect(classesAt(state, 3)).toContain('md-quote');
  });

  it('shows no marks at all when the editor is not focused', () => {
    expect(shown(stateOf('# Ti|tle **bold**'), false)).toBe('Title bold');
  });

  it('hides inline marks unless the selection touches that element', () => {
    expect(shown(stateOf('a **bold** and *it* and `code` and ~~gone~~ end|'))).toBe('a bold and it and code and gone end');
    // A caret right against an element counts as touching it.
    expect(shown(stateOf('a **bold**| b'))).toBe('a **bold** b');
    expect(shown(stateOf('a **bo|ld** and *it*'))).toBe('a **bold** and it');
  });

  it('shows a link as its text, keeping the destination for Mod+click', () => {
    const state = stateOf('see [the note](./a/b.md) and [web](https://x.dev) and [gone](./missing.md)\n|');
    expect(shown(state)).toBe('see the note and web and gone\n');
    const marks = specs(state).filter((s): s is Extract<PreviewSpec, { type: 'mark' }> => s.type === 'mark' && s.cls.includes('md-link'));
    expect(marks.map((m) => [m.attrs?.['data-href'], m.cls.includes('broken')])).toEqual([
      ['./a/b.md', false],
      ['https://x.dev', false],
      ['./missing.md', true],
    ]);
    expect(shown(stateOf('see [the |note](./a/b.md)'))).toBe('see [the note](./a/b.md)');
  });

  it('leaves `[text]` with no destination alone', () => {
    expect(shown(stateOf('a [TODO] here\n|'))).toBe('a [TODO] here\n');
  });

  it('shows wikilinks by their alias or name, with their resolution', () => {
    const doc = '[[Some Note|alias]] [[Gone]] [[Two]]\n';
    const state = plain(doc, doc.length);
    expect(shown(state)).toBe('alias Gone Two\n');
    const cls = specs(state).flatMap((s) => (s.type === 'mark' && s.cls.includes('md-wikilink') ? [s.cls.split(' ').pop()] : []));
    expect(cls).toEqual(['md-wikilink--resolved', 'md-wikilink--broken', 'md-wikilink--ambiguous']);
  });

  it('turns task markers into boxes and bullets of tasks away', () => {
    const state = stateOf('- [ ] open\n- [x] done\n|');
    expect(shown(state)).toBe('◻ open\n☑ done\n');
    expect(specs(state).some((s) => s.type === 'mark' && s.cls === 'md-task-done')).toBe(true);
    expect(shown(stateOf('- [ ] op|en\n'))).toBe('- [ ] open\n');
  });

  it('replaces images it can show, and keeps the source of ones it cannot', () => {
    expect(shown(stateOf('![a cat](./cat.png)\n|'))).toBe('🖼\n');
    expect(shown(stateOf('![a cat](./missing.png)\n|'))).toBe('![a cat](./missing.png)\n');
    // On the caret, the source shows and the image stays beside it.
    const active = specs(stateOf('![a cat](./c|at.png)'));
    expect(active.some((s) => s.type === 'image' && !s.replace)).toBe(true);
  });

  it('attaches numbered SVG sequences to live preview image specs when opted in with ?cycle', () => {
    const seq = { frames: ['canvas-file://ws/page-01.svg', 'canvas-file://ws/page-02.svg'], interval: 700 };
    const seqLinks: PreviewLinks = {
      ...LINKS,
      svgSequence: (src) => (src.includes('?cycle') ? seq : null),
    };
    const md = previewSpecs({ state: stateOf('![Anim](page-01.svg?cycle=700)\n![Static](page-01.svg)\n![[page-01.svg?cycle=700]]\n|'), focused: true, links: seqLinks });
    const images = md.filter((s): s is Extract<PreviewSpec, { type: 'image' }> => s.type === 'image');
    expect(images).toHaveLength(3);
    expect(images[0]!.sequence).toEqual(seq);
    expect(images[1]!.sequence).toBeUndefined();
    expect(images[2]!.sequence).toEqual(seq);
  });

  it('styles fenced code, hiding its fences away from the caret', () => {
    const state = stateOf('```ts\nconst a = 1;\n```\n|');
    expect(shown(state)).toBe('ts\nconst a = 1;\n\n');
    expect(classesAt(state, 1)).toContain('md-codeblock--first');
    expect(classesAt(state, 3)).toContain('md-codeblock--last');
    // Markdown inside code is not previewed.
    expect(shown(stateOf('```\n**not bold**\n```\n|'))).toBe('\n**not bold**\n\n');
  });

  it('marks callouts and tables', () => {
    const doc = '> [!warning] Careful\n> body\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nend';
    const state = plain(doc, doc.length);
    expect(classesAt(state, 1)).toContain('md-callout--warning');
    expect(classesAt(state, 2)).toContain('md-callout');
    expect(classesAt(state, 4)).toContain('md-table--head');
    expect(classesAt(state, 5)).toContain('md-table--delimiter');
  });

  it('adds properties as separate lines in CRLF notes', () => {
    let state = EditorState.create({ doc: 'Body', extensions: [EditorState.lineSeparator.of('\r\n')] });
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    try {
      addPropertyCommand({ state, dispatch: (spec: TransactionSpec) => { state = state.update(spec).state; } } as unknown as EditorView);
      expect(state.sliceDoc()).toBe('---\r\n---\r\nBody');
      expect(frontmatterEnd(state.doc)).toBe(7);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('folds frontmatter into a strip until the caret enters it, and never previews inside it', () => {
    const state = stateOf('---\ntitle: x\n---\n# Head|');
    expect(frontmatterSpecs(state, true)).toEqual([{ type: 'frontmatter', from: 0, to: 16, lines: 3, source: expect.any(String), readOnly: false }]);
    expect(specs(state).filter((s) => 'from' in s && s.from < 16)).toEqual([]);
    const inside = stateOf('---\nti|tle: x\n---\n');
    expect(frontmatterSpecs(inside, true).map((s) => s.type)).toEqual(['line', 'line', 'line']);
    expect(frontmatterEnd(plain('---\na: 1\n').doc)).toBe(-1);
    expect(frontmatterEnd(plain('text\n---\na\n---').doc)).toBe(-1);
  });

  it('hides escapes off the caret', () => {
    expect(shown(stateOf('a \\*star\\* b\n|'))).toBe('a *star* b\n');
  });
});

describe('commands', () => {
  it('wraps, unwraps and pairs marks', () => {
    expect(caretOf(exec(stateOf('a |word| b'), toggleWrap('**')))).toBe('a **|word|** b');
    expect(caretOf(exec(stateOf('a **|word|** b'), toggleWrap('**')))).toBe('a |word| b');
    expect(caretOf(exec(stateOf('a |**word**| b'), toggleWrap('**')))).toBe('a |word| b');
    expect(caretOf(exec(stateOf('a | b'), toggleWrap('`')))).toBe('a `|` b');
  });

  it('sets and clears headings', () => {
    expect(exec(stateOf('ti|tle'), setHeading(2)).doc.toString()).toBe('## title');
    expect(exec(stateOf('### ti|tle'), setHeading(1)).doc.toString()).toBe('# title');
    expect(exec(stateOf('### ti|tle'), setHeading(0)).doc.toString()).toBe('title');
  });

  it('toggles quotes over the selected lines', () => {
    expect(exec(stateOf('|a\nb|'), toggleQuote).doc.toString()).toBe('> a\n> b');
    expect(exec(stateOf('|> a\n> b|'), toggleQuote).doc.toString()).toBe('a\nb');
  });

  it('ticks checklist items and makes lines into them', () => {
    expect(exec(stateOf('- [ ] a|'), toggleChecked).doc.toString()).toBe('- [x] a');
    expect(exec(stateOf('1. [x] a|'), toggleChecked).doc.toString()).toBe('1. [ ] a');
    expect(exec(stateOf('- a|'), toggleChecked).doc.toString()).toBe('- [ ] a');
    expect(exec(stateOf('  a|'), toggleChecked).doc.toString()).toBe('  - [ ] a');
  });
});

describe('tables', () => {
  const T = '| h1 | h2 |\n| --- | --- |\n| a | b |\n| c | d |';

  it('finds the caret cell', () => {
    const t = tableAt(plain(T, T.indexOf('b')), T.indexOf('b'));
    expect(t && [t.row, t.col, t.rows.length]).toEqual([2, 1, 4]);
  });

  it('adds rows below the caret, and under the delimiter from the header', () => {
    expect(exec(plain(T, T.indexOf('a')), addRow(true)).doc.toString()).toBe('| h1 | h2 |\n| --- | --- |\n| a | b |\n|    |    |\n| c | d |');
    expect(exec(plain(T, T.indexOf('h2')), addRow(false)).doc.toString()).toBe('| h1 | h2 |\n| --- | --- |\n|    |    |\n| a | b |\n| c | d |');
  });

  it('adds and deletes columns in every row only', () => {
    const added = exec(plain(`x\n\n${T}\n\ny`, T.indexOf('a') + 3), addColumn(true));
    expect(added.doc.toString()).toBe('x\n\n| h1 | Column | h2 |\n| --- | --- | --- |\n| a |  | b |\n| c |  | d |\n\ny');
    expect(added.doc.sliceString(added.selection.main.head - 2, added.selection.main.head + 2)).toBe('|  |');
    const deleted = exec(plain(T, T.indexOf('b')), deleteColumn);
    expect(deleted.doc.toString()).toBe('| h1 |\n| --- |\n| a |\n| c |');
  });

  it('deletes body rows, never the header or delimiter', () => {
    expect(exec(plain(T, T.indexOf('c')), deleteRow).doc.toString()).toBe('| h1 | h2 |\n| --- | --- |\n| a | b |');
    expect(exec(plain(T, T.indexOf('h1')), deleteRow).doc.toString()).toBe(T);
  });

  it('moves between cells with Tab, skipping the delimiter, adding a row past the end', () => {
    const fromH2 = exec(plain(T, T.indexOf('h2')), moveCell(true));
    expect(fromH2.selection.main.head).toBe(T.indexOf('a'));
    const back = exec(plain(T, T.indexOf('a')), moveCell(false));
    expect(back.selection.main.head).toBe(T.indexOf('h2'));
    const past = exec(plain(T, T.indexOf('d')), moveCell(true));
    expect(past.doc.lines).toBe(5);
  });

  it('keeps tables without outer pipes that way', () => {
    const bare = 'h1 | h2\n--- | ---\na | b';
    expect(exec(plain(bare, bare.indexOf('a')), addColumn(true)).doc.toString()).toBe('h1 | Column | h2\n--- | --- | ---\na |  | b');
  });

  it('inserts a table after a line with text, the first header selected', () => {
    const next = exec(plain('intro', 5), insertTable);
    expect(next.doc.toString()).toBe('intro\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |');
    expect(next.sliceDoc(next.selection.main.from, next.selection.main.to)).toBe('Column 1');
  });

  it('writes the file’s own line breaks', () => {
    const state = EditorState.create({ doc: T.replace(/\n/g, '\r\n'), selection: EditorSelection.cursor(T.indexOf('a')), extensions: [markdownSyntax(), EditorState.lineSeparator.of('\r\n')] });
    const next = exec(state, addRow(true));
    expect(exec(next, deleteRow).sliceDoc()).toEqual(state.sliceDoc());
    const intro = EditorState.create({ doc: 'intro', extensions: [EditorState.lineSeparator.of('\r\n')] });
    const inserted = exec(intro, insertTable);
    expect(inserted.sliceDoc(inserted.selection.main.from, inserted.selection.main.to)).toBe('Column 1');
    expect(exec(intro, insertRule).sliceDoc()).toBe('intro\r\n\r\n---\r\n');
    expect(next.sliceDoc()).toBe('| h1 | h2 |\r\n| --- | --- |\r\n| a | b |\r\n|    |    |\r\n| c | d |');
  });
});

describe('reloads', () => {
  it('changes only what differs', () => {
    expect(textDiff('abcXdef', 'abcYYdef')).toEqual({ from: 3, to: 4, insert: 'YY' });
    expect(textDiff('same', 'same')).toBeNull();
    expect(textDiff('', 'new')).toEqual({ from: 0, to: 0, insert: 'new' });
    expect(textDiff('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' });
  });

  it('never splits a surrogate pair', () => {
    const d = textDiff('a😀b', 'a😃b')!;
    expect(d.insert).toBe('😃');
  });

  it('keeps the caret after a change above it', () => {
    const state = stateOf('one\ntwo|\n');
    const d = textDiff(state.doc.toString(), 'zero\none\ntwo\n')!;
    const next = state.update({ changes: d }).state;
    expect(caretOf(next)).toBe('zero\none\ntwo|\n');
  });
});

describe('[[ completion', () => {
  it('lists files with folders and writes a relative link', () => {
    const files = ['notes/a.md', 'notes/deep/target note.md', 'other/target.md'] as WsPath[];
    const options = wikiOptions({ basePath: 'notes/a.md' as WsPath, files: () => files }, 'target');
    expect(options.map((o) => [o.label, o.detail])).toEqual(expect.arrayContaining([
      ['target.md', 'other'],
      ['target note.md', 'notes/deep'],
    ]));
    expect(options).toHaveLength(2);
    const deep = options.find((o) => o.detail === 'notes/deep')!;
    expect(deep.apply).toBe('[target note](./deep/target%20note.md)');
  });
});

describe('formatting bar commands', () => {
  it('toggles bulleted, numbered and checklist lists', () => {
    expect(exec(stateOf('|a\nb|'), toggleList('bullet')).doc.toString()).toBe('- a\n- b');
    expect(exec(stateOf('|- a\n- b|'), toggleList('bullet')).doc.toString()).toBe('a\nb');
    expect(exec(stateOf('|- a\n- b|'), toggleList('ordered')).doc.toString()).toBe('1. a\n2. b');
    expect(exec(stateOf('|1. a|'), toggleList('check')).doc.toString()).toBe('- [ ] a');
    expect(listKindOf('  - [x] done')).toBe('check');
  });

  it('inserts a horizontal line after the line', () => {
    expect(exec(stateOf('text|'), insertRule).doc.toString()).toBe('text\n\n---\n');
    expect(exec(stateOf('|'), insertRule).doc.toString()).toBe('---\n');
  });

  it('wraps lines in a code fence and removes it again', () => {
    const fenced = exec(stateOf('|a\nb|'), toggleCodeBlock);
    expect(fenced.doc.toString()).toBe('```\na\nb\n```');
    expect(exec(plain(fenced.doc.toString(), 5), toggleCodeBlock).doc.toString()).toBe('a\nb');
  });

  it('links, relinks and unlinks', () => {
    expect(exec(stateOf('see |here|'), setLink('https://x.dev')).doc.toString()).toBe('see [here](https://x.dev)');
    expect(exec(stateOf('|'), setLink('https://x.dev')).doc.toString()).toBe('[https://x.dev](https://x.dev)');
    expect(exec(stateOf('[he|re](https://x.dev)'), setLink('https://y.dev')).doc.toString()).toBe('[here](https://y.dev)');
    expect(exec(stateOf('[he|re](https://x.dev)'), setLink('')).doc.toString()).toBe('here');
  });

  it('reads the format at the caret', () => {
    const at = (marked: string) => markdownFormat({ state: stateOf(marked) } as EditorView);
    expect(at('## Ti|tle').block).toBe('h2');
    expect(at('a **bo|ld** b').marks.bold).toBe(true);
    expect(at('a *it|al* b').marks.italic).toBe(true);
    expect(at('- [ ] ta|sk').list).toBe('check');
    expect(at('> quo|te').quote).toBe(true);
    expect(at('```\nco|de\n```').block).toBe('code');
    expect(at('[li|nk](u)').link).toBe(true);
    // A side note's marker would show as plain text in properties and code.
    for (const text of ['Wo|rds', '## Ti|tle', '---\na: 1\n---\nWo|rds']) expect(at(text).note, text).toBe(true);
    for (const text of ['---\na: 1|\n---\nWords', '```\nco|de\n```', 'A `co|de` b']) expect(at(text).note, text).toBe(false);
  });
});

describe('numbered list depth', () => {
  it('nests the item created by Enter, continues it and returns to the outer sequence', () => {
    const second = exec(stateOf('1. Parent|'), insertNewlineContinueMarkup);
    expect(caretOf(second)).toBe('1. Parent\n2. |');
    const child = exec(second, changeListDepth(false));
    expect(caretOf(child)).toBe('1. Parent\n   1. |');
    const typed = child.update(child.replaceSelection('Child')).state;
    const next = exec(typed, insertNewlineContinueMarkup);
    expect(caretOf(next)).toBe('1. Parent\n   1. Child\n   2. |');
    expect(caretOf(exec(next, changeListDepth(true)))).toBe('1. Parent\n   1. Child\n2. |');
  });

  it('keeps surrounding numbers in sequence and respects wide markers', () => {
    const original = '10) Parent\n11) |\n12) Next';
    const child = exec(stateOf(original), changeListDepth(false));
    expect(caretOf(child)).toBe('10) Parent\n    1) |\n11) Next');
    expect(caretOf(exec(child, changeListDepth(true)))).toBe(original);
  });

  it('joins an existing nested list and ignores code fences', () => {
    expect(caretOf(exec(stateOf('1. A\n   1. B\n2. |'), changeListDepth(false)))).toBe('1. A\n   1. B\n   2. |');
    const code = stateOf('~~~\n1. A\n2. |\n~~~');
    expect(exec(code, changeListDepth(false))).toBe(code);
  });
});

it('adds a footnote at the selection end, retaining the text, unique IDs and line endings', () => {
  const next = exec(stateOf('The |valley|.[^1]\n\n[^1]: Old\n'), insertFootnote('New'));
  expect(next.sliceDoc()).toBe('The valley[^2].[^1]\n\n[^1]: Old\n\n[^2]: New\n');
  expect(next.selection.main.head).toBe('The valley[^2]'.length);
  const end = EditorState.create({ doc: 'End', selection: { anchor: 3 }, extensions: [EditorState.lineSeparator.of('\r\n')] });
  expect(exec(end, insertFootnote('Here')).sliceDoc()).toBe('End[^1]\r\n\r\n[^1]: Here\r\n');
});

it('indents continuation lines and preserves the existing blank separator', () => {
  const state = EditorState.create({ doc: 'A\r\n\r\n', selection: { anchor: 1 }, extensions: [EditorState.lineSeparator.of('\r\n')] });
  expect(exec(state, insertFootnote('first\nsecond')).sliceDoc()).toBe('A[^1]\r\n\r\n[^1]: first\r\n    second\r\n');
});
