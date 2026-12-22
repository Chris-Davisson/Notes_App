import { describe, expect, it } from 'vitest';
import type { WsPath } from '../../contracts/paths';
import { linkText, relativePath, resolveLinkTarget, wikiText } from './resolve';
import { retargetMarkdown, rewriteCanvas, rewriteMarkdown, type Relocate } from './rewrite';
import { scanHtml, scanMarkdown, sourceType } from './scan';

const p = (s: string) => s as WsPath;

/** A folder or file move from `from` to `to`, as the rewrite sees it. */
const mover =
  (from: string, to: string): Relocate =>
  (path) =>
    path === from || path.startsWith(`${from}/`) ? p(to + path.slice(from.length)) : null;

describe('reference scanners', () => {
  it('find links, images, definitions and wikilinks, and skip code', () => {
    const text = [
      '# T',
      'See [a](./a.md#top) and ![img](<../media/my pic.png>) and [web](https://x.y) and [[Other Note|alias]].',
      '`[not](code.md)` and [ok](b.md "title")',
      '```',
      '[fenced](no.md)',
      '```',
      '[ref]: ./c.md',
    ].join('\n');
    const refs = scanMarkdown(text);
    expect(refs.map((r) => [r.kind, r.raw])).toEqual([
      ['wikiLink', 'Other Note'],
      ['mdLink', './a.md#top'],
      ['mdImage', '../media/my pic.png'],
      ['mdLink', 'b.md'],
      ['mdDefinition', './c.md'],
    ]);
    for (const r of refs) expect(text.slice(r.range.start, r.range.end)).toBe(r.raw);
  });

  it('read a side note as text, with only the links inside it', () => {
    const text = 'A[^1] B[^long-name]\n\n[^1]: Survey of 1987.\n[^long-name]: See [map](Map.md) and [[Lake]].\n[^not a note]: ./c.md';
    expect(scanMarkdown(text).map((r) => [r.kind, r.raw])).toEqual([['wikiLink', 'Lake'], ['mdLink', 'Map.md'], ['mdDefinition', './c.md']]);
  });

  it('find relative href and src in HTML, skipping comments, fragments and schemes', () => {
    const html = `<link href="./style.css"><!-- <img src="old.png"> --><a href='#top'>x</a><img src=pic.png><a href="https://x">y</a><img src="data:a">`;
    const refs = scanHtml(html);
    expect(refs.map((r) => r.raw)).toEqual(['./style.css', 'pic.png']);
    for (const r of refs) expect(html.slice(r.range.start, r.range.end)).toBe(r.raw);
  });
});

describe('link paths', () => {
  it('keeps literal hashes and percent escapes distinct from the original query and fragment', () => {
    const target = p('Résumé (1)/Q#2 %20.md');
    const source = p('notes/report.md');
    for (const original of ['old.md', 'a%20b.md', '/old.md']) {
      for (const angle of [true, false]) {
        const rewritten = linkText(source, target, original + '?view=full#Notes', angle);
        expect(rewritten).toContain('Q%232');
        expect(rewritten).toMatch(/%2520\.md\?view=full#Notes$/);
        expect(resolveLinkTarget(source, rewritten)).toBe(target);
      }
    }
  });

  it('resolves relative, root-relative and encoded targets, and refuses to leave the workspace', () => {
    expect(resolveLinkTarget(p('notes/x.md'), './a b.md')).toBe('notes/a b.md');
    expect(resolveLinkTarget(p('notes/x.md'), '../media/my%20pic.png#frag')).toBe('media/my pic.png');
    expect(resolveLinkTarget(p('notes/x.md'), '/top.md')).toBe('top.md');
    expect(resolveLinkTarget(p('x.md'), '../../out.md')).toBeNull();
    expect(resolveLinkTarget(p('index.md'), './notes/a.md')).toBe('notes/a.md');
    expect(resolveLinkTarget(p('index.md'), 'a.md')).toBe('a.md');
    expect(relativePath(p('a/b'), p('a/c/d.md'))).toBe('../c/d.md');
    expect(relativePath(p(''), p('d.md'))).toBe('d.md');
  });

  it('writes links in the style of the one they replace', () => {
    expect(linkText(p('notes/x.md'), p('notes/sub/a.md'), './a.md#h', false)).toBe('./sub/a.md#h');
    expect(linkText(p('notes/x.md'), p('top.md'), './a.md', false)).toBe('../top.md');
    expect(linkText(p('x.md'), p('my notes/a (1).md'), 'a.md', false)).toBe('my%20notes/a%20%281%29.md');
    expect(linkText(p('x.md'), p('my notes/a.md'), 'a.md', true)).toBe('my notes/a.md');
    expect(linkText(p('x.md'), p('d/n é.md'), 'old%20n.md', false)).toBe('d/n%20%C3%A9.md');
    expect(linkText(p('deep/x.md'), p('d/a.md'), '/a.md', false)).toBe('/d/a.md');
    expect(wikiText(p('d/New Name.md'), 'Old Name')).toBe('New Name');
    expect(wikiText(p('d/New Name.md'), 'old/Old Name.md')).toBe('d/New Name.md');
  });
});

describe('rewrites', () => {
  const note = [
    'Links: [a](./a.md), [b](sub/b.md#x), [web](https://x.y), [[a]], ![p](<img/my pic.png>)',
    '`[code](a.md)`',
    '',
    '[def]: a.md',
  ].join('\n');
  /** `[[a]]` names notes/a.md; the wikilink's target after a move, when the move touched it. */
  const wikiAfter = (relocate: Relocate) => (raw: string) => (raw.toLowerCase() === 'a' ? relocate(p('notes/a.md')) : null);

  it('rewrites links to a renamed file and leaves everything else byte for byte', () => {
    const r = rewriteMarkdown(note, { oldPath: p('notes/x.md'), newPath: p('notes/x.md'), relocate: mover('notes/a.md', 'notes/renamed.md'), wikiTarget: wikiAfter(mover('notes/a.md', 'notes/renamed.md')) });
    expect(r.changed).toBe(3);
    expect(r.text).toBe(note.replace('[a](./a.md)', '[a](./renamed.md)').replace('[[a]]', '[[renamed]]').replace('[def]: a.md', '[def]: renamed.md'));
  });

  it('keeps a moved note own links pointing at the same files', () => {
    const r = rewriteMarkdown(note, { oldPath: p('notes/x.md'), newPath: p('archive/2026/x.md'), relocate: mover('notes/x.md', 'archive/2026/x.md'), wikiTarget: wikiAfter(mover('notes/x.md', 'archive/2026/x.md')) });
    expect(r.text).toContain('[a](../../notes/a.md)');
    expect(r.text).toContain('[b](../../notes/sub/b.md#x)');
    expect(r.text).toContain('<../../notes/img/my pic.png>');
    expect(r.text).toContain('[[a]]');
  });

  it('leaves links inside a moved folder alone when both ends moved together', () => {
    const r = rewriteMarkdown(note, { oldPath: p('notes/x.md'), newPath: p('kept/x.md'), relocate: mover('notes', 'kept'), wikiTarget: wikiAfter(mover('notes', 'kept')) });
    expect(r.changed).toBe(0);
    expect(r.text).toBe(note);
  });

  it('treats both .canvas and .page as canvas reference sources', () => {
    expect(sourceType('boards/plan.canvas')).toBe('canvas');
    expect(sourceType('classes/week1.page')).toBe('canvas');
    expect(sourceType('notes/a.md')).toBe('markdown');
    expect(sourceType('notes/a.mdx')).toBe('markdown');
    expect(sourceType('boards/sprint.kanban')).toBe('markdown');
  });

  it('rewrites only the file values of moved .canvas file nodes', () => {
    const canvas = JSON.stringify({ nodes: [
      { id: 'a', type: 'file', file: 'notes/a.md', x: 0, y: 0, width: 1, height: 1 },
      { id: 'b', type: 'file', file: 'other.md', x: 0, y: 0, width: 1, height: 1 },
    ] }, null, '\t');
    const r = rewriteCanvas(canvas, mover('notes', 'kept'));
    expect(r.changed).toBe(1);
    expect(r.text).toBe(canvas.replace('"notes/a.md"', '"kept/a.md"'));
  });

  it('retargets every link written the same way (Broken References)', () => {
    const r = retargetMarkdown('[x](gone.md) and [y](gone.md) and [z](kept.md)', p('n/x.md'), 'gone.md', p('found/here.md'));
    expect(r.text).toBe('[x](../found/here.md) and [y](../found/here.md) and [z](kept.md)');
  });
});
